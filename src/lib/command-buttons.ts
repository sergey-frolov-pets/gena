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
  /** Что отправить при клике; по умолчанию — label. */
  send: string;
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
   * Третье поле после второго «=» — что отправить при клике
   * («/cmd = Лейбл = /cmd реальный»); нет — отправляется лейбл.
   */
  slashCommands: string;
  /** Фразы (по одной на строку): «regex = лейбл = что отправить». */
  phrases: string;
  /** Устаревшее: старые пользовательские фразы. Мигрируется в phrases. */
  customPhrases?: string;
}

/** Стартовый набор — только для первой инициализации настроек. */
// Дефолт до перехода на расширенный словарь (3 кнопки) — для миграции localStorage.
// Старый дефолт (3 кнопки) мигрируется через isLegacySlash.

/** Старый дефолт мог быть отредактирован (без :regex, другой шаблон) —
 *  считаем legacy любой конфигурацию из ровно этих трёх команд с «Подтвердить #». */
function isLegacySlash(v: string): boolean {
  const lines = v.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 3) return false;
  return (
    /^\/approve\s+<[^>]*>\s*=\s*Подтвердить #$/.test(lines[0]) ||
    /^\/approve\s+<[^>]*>\s*=\s*Подтвердить #%s$/.test(lines[0])
  ) && /^\/deny\s*=\s*Отклонить$/.test(lines[1]) && /^\/reload\s*=\s*Перезагрузить$/.test(lines[2]);
}

const DEFAULT_SLASH = [
  "/approve <арг:^[a-f0-9]{8}$> = Подтвердить %s",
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
  "(?:да|ок|okay|хорошо|согласен|согласна|подтверждаю|годится)[.!?]? = Да",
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
      // Миграция: старый дефолт слэш-команд (3 кнопки, label с «#») — заменить на новый.
      else if (isLegacySlash(parsed.slashCommands)) parsed.slashCommands = DEFAULT_SLASH;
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
  /** Что отправить при клике; «%s» — аргумент; пусто — отправить label. */
  send: string;
  /** Если задан — аргумент должен совпасть, иначе кнопка без аргумента. */
  argPattern?: RegExp | null;
}

/** Разделение строки настройки на поля по «=» (до трёх). */
function splitFields(t: string): [string, string, string] {
  const parts = t.split("=").map((p) => p.trim());
  return [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""];
}

/** Убрать простые markdown-обёртки, чтобы триггер ловился в жирном/коде. */
function stripMarkdown(s: string): string {
  return s
    // Маркер списка: «- /approve …», «1. Делать?» — команды и фразы часто в списках.
    .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/^[*_`~]+|[*_`~]+$/g, "")
    .trim();
}

/** Почистить текст кнопки (label/send/raw): невидимые символы и типографика
 *  из копипаста в отправляемую команду попадать не должны. */
function sanitize(s: string): string {
  return s
    .replace(/[\u00A0\u2000-\u200B\u2028\u2029\uFEFF]/g, " ") // NBSP, zero-width, BOM
    .replace(/[\u00AB\u00BB\u201C\u201D\u2018\u2019]/g, (c) =>
      c === "\u2018" || c === "\u2019" ? "'" : '"',
    ) // «ёлочки» и типографские кавычки → прямые
    .replace(/^[*_`~]+|[*_`~]+$/g, "") // markdown-обёртки по краям
    .trim();
}

function parseSlashCommands(text: string): SlashRule[] {
  const rules: SlashRule[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const [cmd, label, send] = splitFields(t);
    if (!cmd.startsWith("/")) continue;
    const parts = cmd.split(/\s+/);
    const prefix = parts[0];
    // Аргумент: «<арг>» — любой токен, «<арг:regex>» — аргумент должен
    // совпасть с шаблоном, иначе кнопка создаётся БЕЗ аргумента (жадный
    // \S+ не приклеит обычное слово из текста к команде).
    let hasArg = false;
    let argPattern: RegExp | null = null;
    if (parts.length > 1 && /^<[^>]+>$/.test(parts[1])) {
      hasArg = true;
      const spec = parts[1].slice(1, -1);
      const colon = spec.indexOf(":");
      if (colon >= 0) {
        try {
          argPattern = new RegExp(spec.slice(colon + 1));
        } catch {
          argPattern = null; // невалидный шаблон — ведём себя как без него
        }
      }
    }
    try {
      const pattern = hasArg
        ? new RegExp(`${prefix}\\s+(\\S+)`, "i")
        : new RegExp(`${prefix}(\\s+\\S+)?`, "i");
      rules.push({ pattern, label, send, argPattern });
    } catch {
      /* невалидная строка — пропускаем */
    }
  }
  return rules;
}

interface PhraseRule {
  pattern: RegExp;
  label: string;
  send: string;
}

function parsePhrases(text: string): PhraseRule[] {
  const rules: PhraseRule[] = [];
  for (const line of text.split("\n")) {
    const [trigger, label, send] = splitFields(line);
    if (!trigger) continue;
    try {
      rules.push({
        // Якорь на весь сегмент: «да» в «когда» не сработает, а сегмент
        // «Делать?» из «…план готов. Делать?» — да.
        pattern: new RegExp(`^\\s*(?:${trigger})\\s*$`, "i"),
        label: label || trigger,
        send,
      });
    } catch {
      /* невалидный regex от пользователя — строку пропускаем */
    }
  }
  return rules;
}

/** Строка текста → кнопка, или null. Совпадение ищется ВНУТРИ строки:
 *  slash-команды — в любом месте строки; фразы — по предложениям строки
 *  (сегмент «Делать?» из «…план готов. Делать?» ловится, а «да» внутри
 *  «когда» — нет). */
function matchLine(
  line: string,
  slash: SlashRule[],
  phrases: PhraseRule[],
): { button: CommandButton; dedupKey: string } | null {
  const stripped = stripMarkdown(line.trim());
  if (!stripped) return null;

  if (stripped.includes("/")) {
    for (const rule of slash) {
      const m = stripped.match(rule.pattern);
      if (m) {
        const arg = m[1] ?? "";
        // Аргумент мог прийти с markdown-мусором («`423873d1`,»): срезаем
        // обрамляющие `*_`~"'" и хвостовую пунктуацию, середину не трогаем.
        const argClean = arg
          .replace(/^[*_`~"']+|[*_`~"']+$/g, "")
          .replace(/[.,;:!?)\]]+$/, "")
          // Обрамление может быть двуслойным («`id`,» → «`id`»): дочищаем.
          .replace(/^[*_`~"']+|[*_`~"']+$/g, "");
        // Шаблон аргумента не совпал → аргумент отбрасывается: обычное
        // слово из текста не приклеивается к команде (кнопка остаётся).
        const argAccepted =
          !rule.argPattern || rule.argPattern.test(argClean);
        const argFinal = argAccepted ? argClean : "";
        // Сырая строка — совпавшая часть («/approve 562f39b2»), а не вся
        // строка с хвостом «(10 мин)»: лишний текст в команду не попадает.
        const matched = sanitize(m[0].trim().replace(arg, argFinal));
        const argSan = sanitize(argFinal);
        const label = sanitize(rule.label ? rule.label.replace("%s", argSan).replace(/#\s*$/, "").trim() : matched);
        const send = rule.send
          ? sanitize(rule.send.replace("%s", argSan))
          : matched;
        // Аргумент значим (есть %s в label/send или шаблон argPattern) —
        // дедуп по полному raw: «/approve <id1>» и «/approve <id2>» —
        // разные кнопки. Иначе («/reload») аргумент декоративный —
        // дедуп по префиксу команды.
        const usesArg =
          rule.argPattern !== null ||
          rule.label.includes("%s") ||
          rule.send.includes("%s");
        const dedupKey = usesArg || !argFinal ? matched : matched.split(/\s+/)[0];
        return { button: { raw: matched, label, send }, dedupKey };
      }
    }
    return null;
  }
  // Фразы: матчим по предложениям строки — не по всей строке сразу.
  // «да» совпадёт в «Да.» или «…готов. Да», но не внутри «когда».
  for (const seg of stripped.split(/(?<=[.!?])\s+|—/)) {
    const segTrim = stripMarkdown(seg);
    if (!segTrim) continue;
    for (const rule of phrases) {
      if (rule.pattern.test(segTrim)) {
        const button = { raw: sanitize(segTrim), label: sanitize(rule.label), send: sanitize(rule.send || rule.label) };
        return { button, dedupKey: button.raw };
      }
    }
  }
  return null;
}

/**
 * Разбор текста ассистента: команды и фразы-триггеры ищутся во ВСЕХ строках
 * сообщения (до 6 кнопок, дубликаты схлопываются). Текст не изменяется —
 * команды остаются в сообщении, кнопки выводятся под ним.
 */
export function parseCommandButtons(
  text: string,
): { buttons: CommandButton[]; displayText: string } {
  if (!text) return { buttons: [], displayText: text };
  loadSettings();
  if (!settings.value.enabled) return { buttons: [], displayText: text };

  const slash = parseSlashCommands(settings.value.slashCommands);
  const phrases = parsePhrases(settings.value.phrases);
  const buttons: CommandButton[] = [];
  const seen = new Set<string>();

  for (const line of text.split("\n")) {
    if (buttons.length >= 6) break;
    const m = matchLine(line, slash, phrases);
    if (m && !seen.has(m.dedupKey)) {
      seen.add(m.dedupKey);
      buttons.push(m.button);
    }
  }

  if (buttons.length === 0) {
    // Фраза может стоять хвостом последнего абзаца: «…план готов. Делать?».
    // Берём последнее короткое предложение (≤ 40 символов) и пробуем его.
    const last = text.split("\n").pop()?.trim() ?? "";
    const tail = last.match(/([^.!\n]{1,40}[.!?]?)\s*$/);
    const tailText = tail?.[1]?.trim() ?? "";
    if (tailText && tailText.length < last.length) {
      const m = matchLine(tailText, slash, phrases);
      if (m) return { buttons: [m.button], displayText: text };
    }
    return { buttons: [], displayText: text };
  }
  return { buttons, displayText: text };
}
