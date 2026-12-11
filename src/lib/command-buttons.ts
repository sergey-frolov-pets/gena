/**
 * Кнопки команд в чате: парсинг slash-команд и подтверждающих фраз из текста
 * ответа ассистента, карта человекочитаемых лейблов, настройки пользователя.
 *
 * Сообщение не меняется в хранилище: строка-команда вырезается из
 * отображаемого текста и превращается в кнопку. Клик по кнопке отправляет
 * команду как обычное сообщение в ту же сессию (тот же путь, что у быстрых
 * ответов).
 */

import { ref, watch } from "vue";

export interface CommandButton {
  /** Сырая строка как она была в тексте, например «/approve 12345». */
  raw: string;
  /** Человекочитаемый лейбл кнопки. */
  label: string;
}

/** Встроенный словарь slash-команд. Порядок = приоритет матчинга. */
const SLASH_RULES: { pattern: RegExp; label: (m: RegExpMatchArray) => string }[] = [
  { pattern: /^\/approve\s+(\S+)/i, label: (m) => `Подтвердить #${m[1]}` },
  { pattern: /^\/deny\s+(\S+)/i, label: () => "Отклонить" },
  { pattern: /^\/unlock\b/i, label: () => "Разблокировать сейф" },
  { pattern: /^\/lock\b/i, label: () => "Заблокировать сейф" },
  { pattern: /^\/recover\b/i, label: () => "Восстановление сейфа" },
  { pattern: /^\/vault\b/i, label: () => "Статус сейфа" },
  { pattern: /^\/project\s+(\S+)/i, label: (m) => `Проект: ${m[1]}` },
  { pattern: /^\/reload\b/i, label: () => "Перезагрузить" },
];

/** Подтверждающие фразы без слэша: текст-триггер → лейбл (регистронезависимо). */
const PHRASE_RULES: { pattern: RegExp; label: string }[] = [
  { pattern: /^\s*делать\s*\?\s*$/i, label: "Делать?" },
  { pattern: /^\s*(?:да|ок|okay|хорошо|согласен|согласна|подтверждаю|годится)\s*[.!?]?\s*$/i, label: "Ответить «Да»" },
  { pattern: /^\s*мерж(?:ить)?\s*[.!]?\s*$/i, label: "Мерж" },
  { pattern: /^\s*коммит(?:ить)?\s*[.!]?\s*$/i, label: "Коммит" },
  { pattern: /^\s*давай\s*[.!]?\s*$/i, label: "Давай" },
];

/** Настройки: включение и пользовательские правила поверх дефолта. */
const SETTINGS_KEY = "gena.commandButtons";

export interface CommandButtonSettings {
  enabled: boolean;
  /** Пользовательские фразы (по одной на строку): «текст = лейбл». */
  customPhrases: string;
}

const settings = ref<CommandButtonSettings>({ enabled: true, customPhrases: "" });

let loaded = false;

function loadSettings(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) Object.assign(settings.value, JSON.parse(raw) as Partial<CommandButtonSettings>);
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

/** Активные фразовые правила: пользовательские первыми, потом дефолт. */
function phraseRules(): { pattern: RegExp; label: string }[] {
  const custom: { pattern: RegExp; label: string }[] = [];
  for (const line of settings.value.customPhrases.split("\n")) {
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const trigger = line.slice(0, eq).trim();
    const label = line.slice(eq + 1).trim() || trigger;
    if (!trigger) continue;
    try {
      custom.push({ pattern: new RegExp(`^\\s*${trigger}\\s*[.!]?\\s*$`, "i"), label });
    } catch {
      /* невалидный regex от пользователя — строку пропускаем */
    }
  }
  return [...custom, ...PHRASE_RULES];
}

/** Строка текста → кнопка, или null. */
function matchLine(
  line: string,
  rules: { pattern: RegExp; label: string }[],
): CommandButton | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) {
    for (const rule of SLASH_RULES) {
      const m = trimmed.match(rule.pattern);
      if (m) return { raw: trimmed, label: rule.label(m) };
    }
    return null;
  }
  for (const rule of rules) {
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

  const rules = phraseRules();
  const lines = text.split("\n");
  const buttons: CommandButton[] = [];
  const consumed = new Set<number>();

  // Команды обычно первой или последней строкой — идём с обоих краёв.
  let top = 0;
  while (top < lines.length && buttons.length < 3) {
    const btn = matchLine(lines[top], rules);
    if (!btn) break;
    buttons.push(btn);
    consumed.add(top);
    if (lines[top + 1]?.trim() === "") consumed.add(top + 1);
    top++;
  }
  let bottom = lines.length - 1;
  while (bottom > top && buttons.length < 3) {
    const btn = matchLine(lines[bottom], rules);
    if (!btn) break;
    buttons.push(btn);
    consumed.add(bottom);
    if (lines[bottom - 1]?.trim() === "") consumed.add(bottom - 1);
    bottom--;
  }

  if (buttons.length === 0) {
    // Фраза может стоять хвостом последнего абзаца: «…план готов. Делать?».
    // Берём последнее короткое предложение (≤ 24 символов) и пробуем его.
    const last = lines[lines.length - 1]?.trim() ?? "";
    const tail = last.match(/([^.!\n]{1,24}[.!?]?)\s*$/);
    const tailText = tail?.[1]?.trim() ?? "";
    if (tailText && tailText.length < last.length) {
      const btn = matchLine(tailText, rules);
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
