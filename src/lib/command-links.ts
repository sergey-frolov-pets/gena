/**
 * Команды в ответе ассистента → кликабельные ссылки `.md-cmd`.
 *
 * Разметка идёт по готовому HTML (после рендера и санитайзера), а не по
 * markdown-тексту. Так ссылки, блоки кода и адреса уже отделены от прозы, и
 * одна и та же команда выглядит одинаково, как бы агент её ни оформил: текстом,
 * жирным, в `обратных кавычках` или с подсвеченной маской внутри.
 */

import { activePhraseRules, activeSlashRules, commandLinksEnabled, type SlashRule } from "@/lib/command-buttons";
import { decodeEntities, escapeHtml } from "@/lib/markdown/markdown";

export interface LinkifyOptions {
  /** Ответ ещё печатается: команда в самом конце может быть недописана. */
  live?: boolean;
}

interface Command {
  /** Границы в видимом тексте. */
  start: number;
  end: number;
  /** Подпись из настроек: у команды — подсказка, у фразы — видимый текст. */
  label: string | null;
  send: string;
  phrase?: boolean;
}

/** Видимый символ и его место в HTML: сущность `&lt;` — один символ. */
interface VisibleText {
  text: string;
  from: number[];
  to: number[];
}

/** Фраз-подтверждений в одном сообщении: дальше это уже не ответ, а список. */
const PHRASE_LIMIT = 8;
const PHRASE_MAX_LENGTH = 40;

/** Корневые каталоги: `/etc` в тексте — путь, а не команда. */
const ROOT_DIRS = new Set([
  "bin", "boot", "dev", "etc", "home", "lib", "media", "mnt", "opt", "proc",
  "root", "sbin", "srv", "sys", "tmp", "usr", "var",
]);

/** Внутри этих тегов команды не ищем. */
const OPAQUE_TAGS = new Set(["pre", "a", "button"]);
/** Не прерывают слово: `foo<b>/bar</b>` — всё ещё «foo/bar». */
const INLINE_TAGS = new Set(["b", "code", "del", "em", "i", "s", "span", "strike", "strong", "sub", "sup", "u"]);

const COMMAND = /\/(\p{L}[\p{L}\p{N}_-]*)/gu;
/** Аргумент-образец: `<id>`, `[имя]`, `%s`, `…` — отправлять нечего. */
const PLACEHOLDER = /[<>{}[\]%…]|\.{3}/;

function tagName(part: string): string {
  return /^<\/?([a-z0-9]+)/i.exec(part)?.[1].toLowerCase() ?? "";
}

function visibleText(html: string): VisibleText {
  const out: VisibleText = { text: "", from: [], to: [] };
  for (const m of html.matchAll(/<[^>]*>|&(?:#\w+|\w+);|[^<&]|[<&]/g)) {
    if (m[0].length > 1 && m[0].startsWith("<")) continue;
    const value = decodeEntities(m[0]);
    for (let i = 0; i < value.length; i += 1) {
      out.from.push(m.index);
      out.to.push(m.index + m[0].length);
    }
    out.text += value;
  }
  return out;
}

function buildCommand(name: string, arg: string, rule: SlashRule | undefined): Pick<Command, "label" | "send"> {
  const raw = arg ? `${name} ${arg}` : name;
  if (!rule) return { label: null, send: raw };
  // Без аргумента подпись «Подтвердить #%s» бессмысленна.
  if (!arg && rule.label.includes("%s")) return { label: null, send: name };
  const fill = (template: string): string => {
    if (template.includes("%s")) return template.replace("%s", () => arg).trim();
    return arg ? `${template} ${arg}` : template;
  };
  return { label: fill(rule.label), send: rule.send ? fill(rule.send) : raw };
}

function ruleFor(name: string, rules: readonly SlashRule[]): SlashRule | undefined {
  return rules.find((rule) => rule.name.toLowerCase() === name.toLowerCase());
}

/**
 * В прозе не видно, где кончается команда: «/help покажет список» и
 * «/weather moscow завтра». Аргументом считаем то, что не похоже на
 * продолжение фразы.
 */
function looksLikeArg(arg: string, text: string, rule: SlashRule | undefined): boolean {
  if (rule && !rule.withArg) return false;
  if (/[\p{N}⟦]/u.test(arg) || /^[#@]/.test(arg)) return true;
  if (rule && /^\p{Lu}/u.test(arg)) return true;
  return /^[a-z]/i.test(arg) && /\p{Script=Cyrillic}/u.test(text);
}

/** Команды внутри фразы. `before` — видимый символ перед фрагментом. */
function findInProse(text: string, before: string, rules: readonly SlashRule[]): Command[] {
  const out: Command[] = [];
  for (const m of text.matchAll(COMMAND)) {
    const start = m.index;
    const prev = start > 0 ? text[start - 1] : before;
    if (prev && !/[\s(«"'“„‘[,;:!?—–|*]/.test(prev)) continue;
    let end = start + m[0].length;
    // Продолжение пути, файла или адреса: `/pico/media`, `/notes.md`.
    if (/^(?:[/\\@=*~&%+]|[.:][\p{L}\p{N}])/u.test(text.slice(end))) continue;
    const rule = ruleFor(m[0], rules);
    if (!rule && ROOT_DIRS.has(m[1].toLowerCase())) continue;

    let arg = "";
    const next = /^\s+(\S+)/.exec(text.slice(end));
    if (next) {
      const word = next[1].replace(/[.,;:!?)»"'”\]]+$/, "");
      if (word && !PLACEHOLDER.test(word) && !word.startsWith("/") && looksLikeArg(word, text, rule)) {
        arg = word;
        end += next[0].length - next[1].length + word.length;
      }
    }
    out.push({ start, end, ...buildCommand(m[0], arg, rule) });
  }
  return out;
}

/** `код` целиком из команды: границы известны, аргументы берём все. */
function commandFromCode(
  codeHtml: string,
  rules: readonly SlashRule[],
): (Pick<Command, "label" | "send"> & { text: string }) | null {
  // Подсветка масок внутри обратных кавычек приходит текстом тега, а не тегом.
  const text = visibleText(codeHtml).text.replace(/<span class="md-[^>]*>|<\/span>/g, "").trim();
  const m = /^(\/\p{L}[\p{L}\p{N}_-]*)(?:\s+(.+))?$/u.exec(text);
  if (!m) return null;
  const arg = (m[2] ?? "").trim();
  if (PLACEHOLDER.test(arg)) return null;
  const rule = ruleFor(m[1], rules);
  if (!rule && ROOT_DIRS.has(m[1].slice(1).toLowerCase())) return null;
  return { text, ...buildCommand(m[1], arg, rule && (rule.withArg || !arg) ? rule : undefined) };
}

function link(command: Pick<Command, "label" | "send" | "phrase">, inner: string): string {
  const klass = command.phrase ? "md-cmd md-cmd--phrase" : "md-cmd";
  const title = command.label && !command.phrase ? ` title="${escapeHtml(command.label)}"` : "";
  return `<a class="${klass}" role="button"${title} data-cmd="${escapeHtml(command.send)}">${inner}</a>`;
}

/** Вставить ссылки в фрагмент; подсветка масок остаётся парной. */
function applyCommands(html: string, visible: VisibleText, commands: readonly Command[]): string {
  let out = "";
  let cursor = 0;
  for (const command of commands) {
    const from = visible.from[command.start];
    const to = visible.to[command.end - 1];
    const source = html.slice(from, to);
    // Маска может начаться до команды или кончиться после неё: такие теги
    // выносим за ссылку, иначе разметка перехлестнётся.
    const open: string[] = [];
    let closeBefore = "";
    for (const tag of source.match(/<[^>]*>/g) ?? []) {
      if (!tag.startsWith("</")) open.push(tag);
      else if (open.length) open.pop();
      else closeBefore += tag;
    }
    const balanced = !closeBefore && open.length === 0;
    const text = visible.text.slice(command.start, command.end);
    const inner = command.phrase ? escapeHtml(command.label ?? text) : balanced ? source : escapeHtml(text);
    out += html.slice(cursor, from) + closeBefore + link(command, inner) + open.join("");
    cursor = to;
  }
  return out + html.slice(cursor);
}

/** Разметить команды в HTML, который вернул `renderMarkdown`. */
export function linkifyCommandsHtml(html: string, options: LinkifyOptions = {}): string {
  if (!html || !commandLinksEnabled()) return html;
  const slash = activeSlashRules();
  const phrases = activePhraseRules();
  const parts = html.split(/(<[^>]*>)/).filter(Boolean);
  const stack: string[] = [];
  let out = "";
  let phraseCount = 0;
  /** Последний видимый символ строки: по нему отличаем команду от «и/или». */
  let before = "";

  const hasTextFrom = (index: number): boolean =>
    parts.slice(index).some((part) => !part.startsWith("<") && part.trim() !== "");

  for (let i = 0; i < parts.length; ) {
    const part = parts[i];
    if (part.startsWith("<") && !/^<\/?span\b/i.test(part)) {
      const name = tagName(part);
      const closing = part.startsWith("</");
      if (!INLINE_TAGS.has(name)) before = "";

      if (!closing && (OPAQUE_TAGS.has(name) || name === "code")) {
        const close = parts.indexOf(`</${name}>`, i + 1);
        const last = close === -1 ? parts.length - 1 : close;
        const inner = parts.slice(i + 1, last).join("");
        const command = name === "code" ? commandFromCode(inner, slash) : null;
        const complete = !options.live || hasTextFrom(last + 1);
        out += command && complete ? link(command, escapeHtml(command.text)) : parts.slice(i, last + 1).join("");
        before = visibleText(inner).text.slice(-1);
        i = last + 1;
        continue;
      }
      if (closing) stack.pop();
      else if (name !== "br" && name !== "hr") stack.push(name);
      out += part;
      i += 1;
      continue;
    }

    // Фрагмент между тегами; подсветка масок (span) его не разрывает.
    let end = i;
    while (end < parts.length && (!parts[end].startsWith("<") || /^<\/?span\b/i.test(parts[end]))) end += 1;
    const chunk = parts.slice(i, end).join("");
    const visible = visibleText(chunk);
    const more = !options.live || hasTextFrom(end);

    let commands: Command[] = [];
    const line = visible.text.trim();
    const wholeLine =
      stack.length === 1 &&
      stack[0] === "p" &&
      /^<(?:p|br)\b/.test(parts[i - 1] ?? "") &&
      /^<(?:\/p|br)\b/.test(parts[end] ?? "");
    if (wholeLine && line && line.length <= PHRASE_MAX_LENGTH && phraseCount < PHRASE_LIMIT) {
      const rule = phrases.find((item) => item.pattern.test(line));
      if (rule) {
        const start = visible.text.indexOf(line);
        commands = [{ start, end: start + line.length, label: rule.label, send: rule.send ?? line, phrase: true }];
        if (more) phraseCount += 1;
      }
    }
    if (commands.length === 0) commands = findInProse(visible.text, before, slash);
    if (!more) commands = commands.filter((c) => visible.text.slice(c.end).trim() !== "");

    out += applyCommands(chunk, visible, commands);
    before = visible.text.slice(-1) || before;
    i = end;
  }
  return out;
}
