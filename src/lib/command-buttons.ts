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
  /** Что отправить в чат при клике (по умолчанию — raw). */
  send: string;
}

/**
 * Дефолт поля «Slash-команды» в настройках. Формат строки:
 * «/команда %s = Подпись (%s — аргумент, опционален)». Третье поле
 * «что отправить» необязательно — по умолчанию команда с аргументом.
 */
const DEFAULT_SLASH_COMMANDS = `/approve %s = Подтвердить #%s
/deny %s = Отклонить
/unlock = Разблокировать сейф
/lock = Заблокировать сейф
/recover = Восстановление сейфа
/vault = Статус сейфа
/project %s = Проект: %s
/reload = Перезагрузить`;

/** Дефолт поля «Фразы-подтверждения»: «regex = подпись = что отправить». */
const DEFAULT_PHRASES = `делать\\s*\\? = Делать?
(да|ок|okay|хорошо|согласен|согласна|подтверждаю|годится)[.!]? = Ответить «Да»
мерж(ить)?[.!]? = Мерж
коммит(ить)?[.!]? = Коммит
давай[.!]? = Давай`;

/** Основные команды для панели кнопок в настройках (raw → клик отправит в чат). */
export function builtinCommands(): CommandButton[] {
  return [
    { raw: "/approve <id>", label: "Подтвердить…", send: "/approve " },
    { raw: "/deny <id>", label: "Отклонить…", send: "/deny " },
    { raw: "/project <имя>", label: "Проект…", send: "/project " },
    { raw: "/vault", label: "Статус сейфа", send: "/vault" },
    { raw: "/lock", label: "Заблокировать сейф", send: "/lock" },
    { raw: "/reload", label: "Перезагрузить", send: "/reload" },
  ];
}

/**
 * Мост «Настройки → Чат»: команда, выбранная кнопкой в настройках.
 * App.vue открывает вкладку чата, ChatView забирает и отправляет.
 */
export const pendingChatCommand = ref<string | null>(null);

/** Настройки: включение и пользовательские правила поверх дефолта. */
const SETTINGS_KEY = "gena.commandButtons";

export interface CommandButtonSettings {
  enabled: boolean;
  /** Пользовательские фразы (по одной на строку): «текст = лейбл». */
  customPhrases: string;
  /** Slash-команды (по одной на строку): «/cmd %s = подпись [= что отправить]». */
  slashCommands: string;
  /** Фразы-подтверждения (по одной на строку): «regex = подпись [= что отправить]». */
  phrases: string;
}

const settings = ref<CommandButtonSettings>({
  enabled: true,
  customPhrases: "",
  slashCommands: DEFAULT_SLASH_COMMANDS,
  phrases: DEFAULT_PHRASES,
});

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

/**
 * Строка формата «a = b [= c]» → { trigger, label, send }, или null.
 */
function parseRuleLine(line: string): { trigger: string; label: string; send: string | null } | null {
  const parts = line.split("=");
  if (parts.length < 2) return null;
  const trigger = parts[0].trim();
  if (!trigger) return null;
  const label = parts[1].trim() || trigger;
  const send = parts.length > 2 && parts.slice(2).join("=").trim() ? parts.slice(2).join("=").trim() : null;
  return { trigger, label, send };
}

/** Заменить %s в шаблоне на аргумент. */
function fillPlaceholder(template: string, arg: string): string {
  return template.includes("%s") ? template.replace("%s", arg) : template + " " + arg;
}

/** Активные slash-правила из настроек: [regex, label-шаблон, send-шаблон]. */
function slashRules(): { pattern: RegExp; label: string; send: string }[] {
  const out: { pattern: RegExp; label: string; send: string }[] = [];
  const source = settings.value.slashCommands ?? DEFAULT_SLASH_COMMANDS;
  for (const line of source.split("\n")) {
    const cmd = line.trim();
    if (!cmd || cmd.startsWith("#")) continue;
    const parsed = parseRuleLine(cmd);
    if (!parsed || !parsed.trigger.startsWith("/")) continue;
    // «/approve %s» → regex «^\/approve(?:\s+(\S+))?»
    const tokens = parsed.trigger.split(/\s+/);
    const base = tokens[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const withArg = tokens.length > 1;
    const argPart = withArg ? "(?:\\s+(\\S+))?" : "";
    const pattern = new RegExp("^" + base + argPart, "i");
    out.push({
      pattern,
      label: parsed.label,
      send: parsed.send ?? parsed.trigger,
    });
  }
  return out;
}

/** Активные фразовые правила: пользовательские (customPhrases + phrases), потом дефолт. */
function phraseRules(): { pattern: RegExp; label: string; send: string | null }[] {
  const custom: { pattern: RegExp; label: string; send: string | null }[] = [];
  const sources = [settings.value.customPhrases, settings.value.phrases ?? DEFAULT_PHRASES];
  for (const source of sources) {
    for (const line of (source ?? "").split("\n")) {
      const parsed = parseRuleLine(line);
      if (!parsed) continue;
      try {
        custom.push({ pattern: new RegExp(`^\\s*${parsed.trigger}\\s*[.!]?\\s*$`, "i"), label: parsed.label, send: parsed.send });
      } catch {
        /* невалидный regex от пользователя — строку пропускаем */
      }
    }
  }
  return custom;
}

type InlineSlashRule = { pattern: RegExp; label: string; send: string };

/** Slash-правила для поиска команды-подстроки внутри строки. */
function slashInlineRules(): InlineSlashRule[] {
  const out: InlineSlashRule[] = [];
  for (const r of slashRules()) {
    try {
      const pattern = new RegExp(r.pattern.source.replace(/^\^/, ""), r.pattern.flags);
      out.push({ pattern, label: r.label, send: r.send });
    } catch {
      /* не должно случиться: исходный паттерн уже валиден */
    }
  }
  return out;
}

/** Разбить строку на сегменты: inline-code (`…`) защищён, остальное открыто. */
function splitInlineSegments(line: string): { text: string; protected: boolean }[] {
  const out: { text: string; protected: boolean }[] = [];
  for (const part of line.split(/(`[^`]*`)/g)) {
    if (!part) continue;
    const isProtected = part.startsWith("`") && part.endsWith("`") && part.length > 1;
    out.push({ text: part, protected: isProtected });
  }
  return out;
}

/**
 * Найти slash-команду внутри строки (не с начала строки). Команда должна
 * начинаться после не-буквы и не-слэша, чтобы «см. /approve 5» сработало,
 * а «foo/approve» — нет. Возвращает кнопку или null. Кнопка добавляется
 * без вырезания команды из текста.
 */
function matchInlineCommand(line: string): CommandButton | null {
  for (const seg of splitInlineSegments(line)) {
    if (seg.protected) continue;
    for (const rule of slashInlineRules()) {
      let m: RegExpExecArray | null;
      const re = rule.pattern.global ? rule.pattern : new RegExp(rule.pattern.source, rule.pattern.flags + "g");
      while ((m = re.exec(seg.text)) !== null) {
        if (m.index === 0) continue; // совпадение с началом строки — случай matchLine
        const before = seg.text[m.index - 1];
        if (/[\w\/]/.test(before)) continue;
        const raw0 = m[0];
        const arg0 = m[1] ?? "";
        // Концевая пунктуация не часть команды: «/approve 12345,» → «12345».
        const trimTail = (s: string) => s.replace(/[.,;:!?]+$/, "");
        const arg = trimTail(arg0);
        const raw = trimTail(raw0);
        return {
          raw,
          label: arg ? fillPlaceholder(rule.label, arg) : rule.label,
          send: arg ? fillPlaceholder(rule.send, arg) : rule.send,
        };
      }
    }
  }
  return null;
}

/**
 * Команды в тексте сообщения → инлайн-ссылки `[label](gena-cmd:<encoded>)`.
 * Текст не вырезается: команда остаётся в предложении, но становится
 * кликабельной. Код-блоки и inline-code не размечаются.
 */
export function linkifyCommands(text: string): string {
  if (!text) return text;
  loadSettings();
  if (!settings.value.enabled) return text;

  const rules = phraseRules();
  const lines = text.split("\n");
  const out: string[] = [];
  let found = 0;

  let inCodeBlock = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      out.push(line);
      continue;
    }
    if (inCodeBlock || found >= LINK_LIMIT) {
      out.push(line);
      continue;
    }
    out.push(linkifyLine(line, rules, () => found < LINK_LIMIT && found++ < LINK_LIMIT));
  }
  return out.join("\n");
}

const LINK_LIMIT = 8;

/** Одна строка: разметка команд и фраз без повреждения остального текста. */
function linkifyLine(
  line: string,
  rules: { pattern: RegExp; label: string; send: string | null }[],
  allow: () => boolean,
): string {
  // Инлайн-код (`…`) защищён: «`/approve 1`» остаётся текстом.
  const segments = splitInlineSegments(line);
  let result = "";
  for (const seg of segments) {
    if (seg.protected) {
      result += seg.text;
      continue;
    }
    result += linkifySegment(seg.text, rules, allow);
  }
  return result;
}

/** Разметка команд в незащищённом сегменте строки. */
function linkifySegment(
  segment: string,
  rules: { pattern: RegExp; label: string; send: string | null }[],
  allow: () => boolean,
): string {
  const events: { index: number; raw: string; label: string; send: string }[] = [];

  // Slash-команды в любом месте сегмента.
  for (const rule of slashInlineRules()) {
    const re = rule.pattern.global
      ? rule.pattern
      : new RegExp(rule.pattern.source, rule.pattern.flags + "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(segment)) !== null) {
      if (m.index > 0 && /[\w\/]/.test(segment[m.index - 1])) continue;
      const arg0 = m[1] ?? "";
      const trimTail = (s: string) => s.replace(/[.,;:!?]+$/, "");
      const arg = trimTail(arg0);
      const raw = trimTail(m[0]);
      if (!raw) continue;
      events.push({
        index: m.index,
        raw,
        label: arg ? fillPlaceholder(rule.label, arg) : rule.label,
        send: arg ? fillPlaceholder(rule.send, arg) : rule.send,
      });
    }
  }

  // Любая другая /команда в любом месте сегмента — тоже ссылка.
  const generic = /(^|[^\w\/`])(\/[\wа-яё-]+(?:\s+[\wа-яё.,:;!?#-]+)?)/giu;
  let gm: RegExpExecArray | null;
  while ((gm = generic.exec(segment)) !== null) {
    const idx = gm.index + gm[1].length;
    const raw = gm[2].replace(/[.,;:!?]+$/, "");
    if (!raw) continue;
    // Путь, не команда: после совпадения идёт `/` (`/pico/media/…`)
    // или другой слэш-разделитель пути (`/root/.picoclaw/…`).
    const after = segment.slice(idx + raw.length, idx + raw.length + 1);
    if (after === "/") continue;
    // Markdown-ссылка/URL: `/` в начале — часть `](/path)` или `https://`.
    if (gm[1] && /[(\[=]/.test(gm[1])) continue;
    events.push({ index: idx, raw, label: raw, send: raw });
  }

  // Фразы-подтверждения: только целая короткая строка (как в parseCommandButtons).
  const trimmed = segment.trim();
  if (trimmed && trimmed.length <= 40 && trimmed === segment.replace(/^\s+|\s+$/g, "") && segment.length <= 40) {
    for (const rule of rules) {
      if (rule.pattern.test(trimmed)) {
        events.push({
          index: segment.indexOf(trimmed),
          raw: trimmed,
          label: rule.label,
          send: rule.send ?? trimmed,
        });
        break;
      }
    }
  }

  if (events.length === 0) return segment;
  // Уникальные совпадения по позиции, слева направо.
  const unique = events
    .filter((e) => e.raw && e.index >= 0)
    .sort((a, b) => a.index - b.index)
    .filter((e, i, arr) => i === 0 || e.index !== arr[i - 1].index);
  let out = "";
  let cursor = 0;
  for (const e of unique) {
    if (!allow()) break;
    if (e.index < cursor) continue; // пересечение — пропускаем
    out += segment.slice(cursor, e.index);
    const href = `gena-cmd:${encodeURIComponent(e.send)}`;
    out += `[${e.label.replace(/[\[\]]/g, "")}](<${href}>)`;
    cursor = e.index + e.raw.length;
  }
  out += segment.slice(cursor);
  return out;
}

/** Строка текста → кнопка, или null. */
function matchLine(
  line: string,
  rules: { pattern: RegExp; label: string; send: string | null }[],
): CommandButton | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) {
    for (const rule of slashRules()) {
      const m = trimmed.match(rule.pattern);
      if (m) {
        const arg = m[1] ?? "";
        return {
          raw: trimmed,
          label: arg ? fillPlaceholder(rule.label, arg) : rule.label,
          send: arg ? fillPlaceholder(rule.send, arg) : rule.send,
        };
      }
    }
    // Любая другая /команда — тоже кнопка: лейбл и отправка = сама команда.
    if (/^\/[\wа-яё-]+(\s+\S+)*$/.test(trimmed)) {
      return { raw: trimmed, label: trimmed, send: trimmed };
    }
    return null;
  }
  for (const rule of rules) {
    if (rule.pattern.test(trimmed)) {
      return { raw: trimmed, label: rule.label, send: rule.send ?? trimmed };
    }
  }
  return null;
}

/**
 * Разбор текста ассистента: короткие строки-команды/фразы в начале или в
 * конце сообщения (максимум 6) превращаются в кнопки и вырезаются из текста.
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

  // Команды могут быть в любой строке сообщения, не только с краёв.
  // Код-блоки (```) — многострочные: строки внутри блока не сканируются.
  let inCodeBlock = false;
  for (let i = 0; i < lines.length && buttons.length < 6; i++) {
    if (/^\s*```/.test(lines[i])) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    const btn = matchLine(lines[i], rules);
    if (btn) {
      buttons.push(btn);
      consumed.add(i);
      continue;
    }
    // Slash-команда в середине строки: кнопка, но строка остаётся в тексте.
    if (buttons.length < 6) {
      const inline = matchInlineCommand(lines[i]);
      if (inline) buttons.push(inline);
    }
  }

  if (buttons.length === 0) return { buttons: [], displayText: text };
  const displayText = lines.filter((_, i) => !consumed.has(i)).join("\n").trim();
  return { buttons, displayText };
}