/**
 * Кнопки команд в чате: парсинг slash-команд и подтверждающих фраз из текста
 * ответа ассистента, карта человекочитаемых лейблов, настройки пользователя.
 *
 * Сообщение не меняется в хранилище: строка-команда вырезается из
 * отображаемого текста и превращается в кнопку. Клик по кнопке отправляет
 * команду как обычное сообщение в ту же сессию (тот же путь, что у быстрых
 * ответов).
 *
 * Все правила (slash-команды и фразы) задаются ТОЛЬКО в настройках —
 * никаких хардкод-словарей в коде. При первом запуске настройки сидируются
 * стартовым набором, дальше пользователь волен менять/удалять что угодно.
 */

import { ref, watch } from "vue";

export interface CommandButton {
  /** Сырая строка как она была в тексте, например «/approve 12345». */
  raw: string;
  /** Человекочитаемый лейбл кнопки. */
  label: string;
}

/** Настройки: включение и все правила (по одной записи на строку). */
const SETTINGS_KEY = "gena.commandButtons";

export interface CommandButtonSettings {
  enabled: boolean;
  /**
   * Slash-команды: строка на команду. Форматы:
   *   «/approve <арг> = Подтвердить #»   — «#» заменяется аргументом,
   *   «/vault = Статус сейфа»            — без аргумента,
   *   «/custom»                          — лейбл = сама команда.
   */
  slashCommands: string;
  /** Фразы (по одной на строку): «regex-префикс = лейбл». */
  phrases: string;
  /** Устаревшее: старые пользовательские фразы. Мигрируется в phrases. */
  customPhrases?: string;
}

/** Стартовый набор — только для первой инициализации настроек. */
const DEFAULT_SLASH = [
  "/approve <арг> = Подтвердить #%s",
  "/deny = Отклонить",
  "/unlock = Разблокировать сейф",
  "/lock = Заблокировать сейф",
  "/recover = Восстановление сейфа",
  "/vault = Статус сейфа",
  "/project <арг> = Проект: %s",
  "/reload = Перезагрузить",
].join("\n");

const DEFAULT_PHRASES = [
  "делать\\s*[!?] = Делать?",
  "(?:да|ок|okay|хорошо|согласен|согласна|подтверждаю|годится)[.!?]? = Ответить «Да»",
  "мерж(?:ить)?[.!]? = Мерж",
  "коммит(?:ить)?[.!]? = Коммит",
  "давай[.!]? = Давай",
].join("\n");

const settings = ref<CommandButtonSettings>({
  enabled: true,
  slashCommands: DEFAULT_SLASH,
  phrases: DEFAULT_PHRASES,
});

let loaded = false;

/** Для тестов: подставить настройки напрямую, минуя localStorage. */
export function seedSettings(s: Partial<CommandButtonSettings>): void {
  Object.assign(settings.value, s);
  loaded = true;
}

export function resetCommandButtonsForTests(): void {
  loaded = false;
}

function loadSettings(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CommandButtonSettings>;
      // Миграция: старые настройки без словарей — сидируем недостающее.
      if (!parsed.slashCommands) parsed.slashCommands = DEFAULT_SLASH;
      if (!parsed.phrases) {
        parsed.phrases = parsed.customPhrases
          ? `${parsed.customPhrases}\n${DEFAULT_PHRASES}`
          : DEFAULT_PHRASES;
      }
      delete parsed.customPhrases;
      Object.assign(settings.value, parsed);
    }
  } catch {
    /* битый JSON — работаем на дефолте */
  }
  watch(
    settings,
    (v) => localStorage.setItem(SETTINGS_KEY, JSON.stringify(v)),
    { deep: true },
  );
}

/** Вызвать в setup компонента (настроек или чата) — включает persist. */
export function useCommandButtons() {
  loadSettings();
  return { settings };
}

interface SlashRule {
  pattern: RegExp;
  /** Лейбл; «%s» заменяется аргументом команды (если есть). */
  label: string;
}

function parseSlashCommands(text: string): SlashRule[] {
  const rules: SlashRule[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const eq = t.indexOf("=");
    const cmd = (eq < 0 ? t : t.slice(0, eq)).trim();
    const label = eq < 0 ? "" : t.slice(eq + 1).trim();
    if (!cmd.startsWith("/")) continue;
    const parts = cmd.split(/\s+/);
    const prefix = parts[0];
    const hasArg = parts.length > 1;
    try {
      const pattern = hasArg
        ? new RegExp(`^${prefix}\\s+(\\S+)`, "i")
        : new RegExp(`^${prefix}(\\s+\\S+)?`, "i");
      rules.push({ pattern, label });
    } catch {
      /* невалидная строка — пропускаем */
    }
  }
  return rules;
}

function parsePhrases(text: string): { pattern: RegExp; label: string }[] {
  const rules: { pattern: RegExp; label: string }[] = [];
  for (const line of text.split("\n")) {
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const trigger = line.slice(0, eq).trim();
    const label = line.slice(eq + 1).trim() || trigger;
    if (!trigger) continue;
    try {
      rules.push({ pattern: new RegExp(`^\\s*${trigger}\\s*$`, "i"), label });
    } catch {
      /* невалидный regex от пользователя — строку пропускаем */
    }
  }
  return rules;
}

/** Строка текста → кнопка, или null. */
function matchLine(
  line: string,
  slash: SlashRule[],
  phrases: { pattern: RegExp; label: string }[],
): CommandButton | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) {
    for (const rule of slash) {
      const m = trimmed.match(rule.pattern);
      if (m) {
        const arg = m[1] ?? "";
        const label = rule.label ? rule.label.replace("%s", arg) : trimmed;
        return { raw: trimmed, label };
      }
    }
    return null;
  }
  for (const rule of phrases) {
    if (rule.pattern.test(trimmed)) return { raw: trimmed, label: rule.label };
  }
  return null;
}

/**
 * Разбор текста ассистента: короткие строки-команды/фразы в начале или в
 * конце сообщения (максимум 3) превращаются в кнопки и вырезаются из текста.
 */
export function parseCommandButtons(
  text: string,
): { buttons: CommandButton[]; displayText: string } {
  if (!text) return { buttons: [], displayText: text };
  loadSettings();
  if (!settings.value.enabled) return { buttons: [], displayText: text };

  const slash = parseSlashCommands(settings.value.slashCommands);
  const phrases = parsePhrases(settings.value.phrases);
  const lines = text.split("\n");
  const buttons: CommandButton[] = [];
  const consumed = new Set<number>();

  // Команды обычно первой или последней строкой — идём с обоих краёв.
  let top = 0;
  while (top < lines.length && buttons.length < 3) {
    const btn = matchLine(lines[top], slash, phrases);
    if (!btn) break;
    buttons.push(btn);
    consumed.add(top);
    if (lines[top + 1]?.trim() === "") consumed.add(top + 1);
    top++;
  }
  let bottom = lines.length - 1;
  while (bottom > top && buttons.length < 3) {
    const btn = matchLine(lines[bottom], slash, phrases);
    if (!btn) break;
    buttons.push(btn);
    consumed.add(bottom);
    if (lines[bottom - 1]?.trim() === "") consumed.add(bottom - 1);
    bottom--;
  }

  if (buttons.length === 0) {
    // Фраза может стоять хвостом последнего абзаца: «…план готов. Делать?».
    // Берём последнее короткое предложение (≤ 24 символа) и пробуем его.
    const last = lines[lines.length - 1]?.trim() ?? "";
    const tail = last.match(/([^.!\n]{1,24}[.!?]?)\s*$/);
    const tailText = tail?.[1]?.trim() ?? "";
    if (tailText && tailText.length < last.length) {
      const btn = matchLine(tailText, slash, phrases);
      if (btn) {
        return {
          buttons: [btn],
          displayText: text.slice(0, text.lastIndexOf(tailText)).trimEnd(),
        };
      }
    }
    return { buttons: [], displayText: text };
  }
  const displayText = lines.filter((_, i) => !consumed.has(i)).join("\n").trim();
  return { buttons, displayText };
}
