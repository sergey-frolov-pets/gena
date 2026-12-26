/**
 * Формат токенов справочника.
 *
 * Канонический вид: `⟦имя⟧` (U+27E6 / U+27E7). Эти скобки почти не встречаются
 * в обычном тексте, не ломают markdown и LaTeX, а санитайзер пропускает их как текст.
 *
 * На вводе терпим привычные `[[имя]]` и `{{имя}}` — они приводятся к канону.
 */

export const TOKEN_OPEN = "\u27E6";
export const TOKEN_CLOSE = "\u27E7";

/** Верхняя граница длины имени: длиннее — уже не имя, а абзац. */
export const TOKEN_MAX_NAME = 80;

/** Символы, которые нельзя ставить внутрь имени: сломают разбор токенов. */
const FORBIDDEN = /[\u27E6\u27E7[\]{}<>\r\n\t]/;

/** `[[имя]]` и `{{имя}}` — привычная запись токена на клавиатуре. */
const BRACKET_FORMS = /\[\[([^[\]\r\n]{1,80})\]\]|\{\{([^{}\r\n]{1,80})\}\}/g;

/** Код в тексте: блок ``` … ``` или `строка`. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]+`/g;

/** Канонический токен: без вложенных скобок и переносов строки. */
const TOKEN = /\u27E6([^\u27E6\u27E7\r\n]{1,120})\u27E7/g;

export interface ParsedToken {
  /** Имя внутри токена, без скобок. */
  name: string;
  /** Смещение первого символа токена в тексте. */
  start: number;
  /** Смещение сразу после закрывающей скобки. */
  end: number;
  /** Исходный фрагмент целиком, вместе со скобками. */
  raw: string;
}

/** Имя токена: убрать лишние пробелы, скобки по краям и переводы строк. */
export function normalizeTokenName(raw: string): string {
  return String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/^[\u27E6\u27E7[\]{}]+/, "")
    .replace(/[\u27E6\u27E7[\]{}]+$/, "")
    .trim()
    .slice(0, TOKEN_MAX_NAME);
}

/** Ключ уникальности имени — без учёта регистра. */
export function tokenNameKey(name: string): string {
  return normalizeTokenName(name).toLowerCase();
}

/** Годится ли имя для токена. */
export function isValidTokenName(name: string): boolean {
  const value = normalizeTokenName(name);
  return value.length > 0 && value.length <= TOKEN_MAX_NAME && !FORBIDDEN.test(value);
}

/** Канонический токен по имени. */
export function formatToken(name: string): string {
  return `${TOKEN_OPEN}${normalizeTokenName(name)}${TOKEN_CLOSE}`;
}

/**
 * Привести `[[…]]` и `{{…}}` к канону. Уже канонические токены не трогаются.
 *
 * Те же скобки — обычный синтаксис кода: `[[ -f x ]]` в bash, `{{ user }}` в
 * шаблонах. Поэтому незнакомое имя внутри кода или с пробелами у скобок
 * остаётся как есть; знакомое (`isKnown`) приводится к канону всегда.
 */
export function normalizeTokenForms(text: string, isKnown?: (name: string) => boolean): string {
  const source = String(text ?? "");
  if (!source.includes("[[") && !source.includes("{{")) return source;
  const code = [...source.matchAll(CODE)].map((m) => [m.index, m.index + m[0].length] as const);
  return source.replace(BRACKET_FORMS, (raw: string, square: string, curly: string, at: number) => {
    const name = square ?? curly;
    const canonical = `${TOKEN_OPEN}${name}${TOKEN_CLOSE}`;
    if (isKnown?.(name)) return canonical;
    if (name !== name.trim()) return raw;
    return code.some(([from, to]) => at >= from && at < to) ? raw : canonical;
  });
}

/** Все канонические токены текста, по порядку. */
export function parseTokens(text: string): ParsedToken[] {
  const result: ParsedToken[] = [];
  for (const match of String(text ?? "").matchAll(TOKEN)) {
    const name = normalizeTokenName(match[1]);
    if (!name) continue;
    result.push({ name, start: match.index, end: match.index + match[0].length, raw: match[0] });
  }
  return result;
}

/** Сколько канонических токенов в тексте. */
export function countTokens(text: string): number {
  return parseTokens(text).length;
}

/** Значение по имени токена либо `undefined`, если имя не найдено. */
export type TokenLookup = (name: string) => string | undefined;

/**
 * Заменить токены на значения. Неизвестные имена остаются как есть —
 * человек должен видеть, что токен не опознан, а текст не должен теряться.
 */
export function tokensToValues(text: string, lookup: TokenLookup): string {
  const source = String(text ?? "");
  const tokens = parseTokens(source);
  if (tokens.length === 0) return source;
  let out = "";
  let from = 0;
  for (const token of tokens) {
    out += source.slice(from, token.start);
    const value = lookup(token.name);
    out += value && value.trim() ? value : token.raw;
    from = token.end;
  }
  return out + source.slice(from);
}
