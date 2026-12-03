/**
 * Автоскрытие как настоящие токены (M2).
 *
 * Раньше «Скрыть» вставлял в текст `[сумма]` — просто текст. Значение
 * пропадало: ни показать, ни подсветить, ни вернуть. Здесь находка
 * превращается в обычный токен справочника `⟦сумма1⟧`, который записывается
 * записью с `source: "auto"`. Дальше всё работает общим кодом: показ значений
 * (`restoreValues`), подсветка (`highlight`), отправка (`outgoing`).
 *
 * Функции чистые: база и справочник сюда не ходят. Запись делает вызывающий —
 * одним пакетом (`saveTokens`), а не записью на находку.
 */

import type { Finding, FindingType } from "@/domain/privacy/detect";
import { MASK_LABEL } from "@/domain/privacy/mask";
import { formatToken, parseTokens, tokenNameKey } from "@/domain/token/format";
import type { TokenEntry } from "@/lib/tokens/registry";
import type { TokenType } from "@/storage/types";

/** Тип находки → тип записи справочника. */
const TOKEN_TYPE: Record<FindingType, TokenType> = {
  person: "person",
  address: "geo",
  phone: "phone",
  email: "email",
  money: "amount",
  date: "date",
  card: "account",
  account: "account",
};

export function tokenTypeOf(type: FindingType): TokenType {
  return TOKEN_TYPE[type];
}

/**
 * Ключ значения для поиска дублей: «1 200 ₽» и «1200 ₽» — одно,
 * «8 999 123-45-67» и «89991234567» — одно.
 */
export function valueKey(raw: string): string {
  const value = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!value) return "";
  const digits = value.replace(/\D+/g, "");
  if (digits.length >= 7 && !/\p{L}/u.test(value)) return digits;
  return value.replace(/\s+/g, "").toLocaleLowerCase();
}

/**
 * Имя для авто-токена: всегда с номером, начиная с 1 — «сумма1», «телефон1»,
 * «имя1». Даже единственное вхождение получает номер. Номер берётся
 * наименьший свободный: если «имя1» уже занято, будет «имя2». Старые
 * записи без номера («сумма») номер не занимают.
 */
export function autoTokenName(kind: FindingType, taken: readonly string[]): string {
  const base = MASK_LABEL[kind];
  const used = new Set(taken.map((name) => tokenNameKey(name)));
  let n = 1;
  while (used.has(tokenNameKey(`${base}${n}`)) && n < 1000) n += 1;
  return `${base}${n}`;
}

/**
 * Имя для значения: то же значение → то же имя, номер не растёт.
 *
 * Сначала смотрим `assigned` (уже выдали в этом проходе), затем запись
 * справочника по value/variants, иначе новый `autoTokenName` и запись в
 * `assigned`. Так два «Сергей» оба получат «имя1», а не «имя1»/«имя2».
 */
export function nameForValue(
  value: string,
  kind: FindingType,
  entries: readonly TokenEntry[],
  taken: readonly string[],
  assigned: Map<string, string>,
): string {
  const key = valueKey(value);
  if (!key) return autoTokenName(kind, taken);
  const remembered = assigned.get(key);
  if (remembered) return remembered;
  const existing = entries.find(
    (entry) =>
      valueKey(entry.value) === key ||
      (entry.variants ?? []).some((item) => valueKey(item) === key),
  );
  if (existing) {
    assigned.set(key, existing.name);
    return existing.name;
  }
  const name = autoTokenName(kind, taken);
  assigned.set(key, name);
  return name;
}

export interface PlannedToken {
  name: string;
  value: string;
  type: TokenType;
  confidence?: number;
}

export interface AutoTokenPlan {
  /** Текст с токенами вместо находок. */
  text: string;
  /** Записи, которых ещё нет в справочнике. */
  create: PlannedToken[];
  /** Имена, под которые подошли уже существующие записи. */
  reused: string[];
  /** Сколько находок скрыто (новые и повторно использованные). */
  hidden: number;
}

/** Спаны уже стоящих в тексте токенов: находка внутри них не наша. */
function overlaps(
  span: { start: number; end: number },
  spans: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  return spans.some((other) => span.start < other.end && other.start < span.end);
}

/**
 * План замены: какие значения станут токенами и как будет выглядеть текст.
 *
 * `types` — что скрывать (снятая галочка типа означает «оставить как есть»).
 * `entries` — записи, видимые в этом диалоге; среди них ищем дубль по значению,
 * чтобы «1 200 ₽» второй раз не завёл новое имя.
 * `taken` — все имена справочника: ручные записи не перекрываем.
 */
export function planAutoTokens(
  text: string,
  findings: readonly Finding[],
  types: ReadonlySet<FindingType> | null,
  entries: readonly TokenEntry[],
  taken: readonly string[] = entries.map((entry) => entry.name),
): AutoTokenPlan {
  const source = String(text ?? "");
  const chosen = (types ? findings.filter((finding) => types.has(finding.type)) : [...findings])
    .filter((finding) => finding.end > finding.start)
    .sort((a, b) => a.start - b.start);

  const textTokens = parseTokens(source);
  const existingTokens = textTokens.map((token) => ({ start: token.start, end: token.end }));
  const byValue = new Map<string, string>();
  for (const entry of entries) {
    const key = valueKey(entry.value);
    if (key && !byValue.has(key)) byValue.set(key, entry.name);
  }

  // Имена токенов, уже стоящих в тексте, тоже заняты: иначе новый авто-токен
  // мог бы получить то же имя, что и токен из прошлого сообщения.
  const names = [...taken, ...textTokens.map((token) => token.name)];
  const create: PlannedToken[] = [];
  const reused: string[] = [];
  const pieces: string[] = [];
  let cursor = 0;
  let hidden = 0;

  for (const finding of chosen) {
    if (finding.start < cursor) continue;
    if (overlaps(finding, existingTokens)) continue;

    const value = source.slice(finding.start, finding.end);
    const key = valueKey(value || finding.value);
    if (!key) continue;

    let name = byValue.get(key);
    if (name) {
      if (!reused.includes(name)) reused.push(name);
    } else {
      name = autoTokenName(finding.type, names);
      names.push(name);
      byValue.set(key, name);
      create.push({
        name,
        value,
        type: tokenTypeOf(finding.type),
        confidence: finding.confidence,
      });
    }

    pieces.push(source.slice(cursor, finding.start));
    pieces.push(formatToken(name));
    cursor = finding.end;
    hidden += 1;
  }

  if (!hidden) {
    return { text: source, create: [], reused: [], hidden: 0 };
  }
  pieces.push(source.slice(cursor));
  return { text: pieces.join(""), create, reused, hidden };
}

/** Имя записи, под которое подходит это значение (для «вернуть текст»). */
export function tokenNameOfValue(value: string, entries: readonly TokenEntry[]): string | undefined {
  const key = valueKey(value);
  if (!key) return undefined;
  return entries.find((entry) => valueKey(entry.value) === key)?.name;
}

/**
 * Имя для слова, которое ПД не считается: «слово1», «слово2».
 *
 * Человек всё равно напишет своё в панели, но пустое имя выглядит поломкой —
 * подставляем нейтральное и сразу ставим его в поле ввода.
 */
export function autoWordName(taken: readonly string[]): string {
  const used = new Set(taken.map((name) => tokenNameKey(name)));
  let n = 1;
  while (used.has(tokenNameKey(`слово${n}`)) && n < 1000) n += 1;
  return `слово${n}`;
}

/** Буква, цифра или подчёркивание — то, из чего состоит «слово» под пальцем. */
function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[\p{L}\p{N}_]/u.test(ch);
}

/**
 * Слово под кареткой: границы по буквам и цифрам.
 *
 * Тап между символами даёт позицию после буквы — берём символ слева. Каретка
 * на пробеле слова не даёт: панель с пустым фрагментом бесполезна.
 * Дефис внутри слова («карта-1») слово не разрывает, но крайним не считается.
 */
export function wordAt(text: string, offset: number): { start: number; end: number } | null {
  const source = String(text ?? "");
  if (!source) return null;
  const pos = Math.min(Math.max(Math.trunc(offset), 0), source.length);
  let index = pos;
  if (!isWordChar(source[index]) && isWordChar(source[index - 1])) index = pos - 1;
  if (!isWordChar(source[index])) return null;
  let start = index;
  while (start > 0 && isWordChar(source[start - 1])) start -= 1;
  let end = index + 1;
  while (end < source.length && isWordChar(source[end])) end += 1;
  // Дефис внутри: «карта-1» — одно слово, пока справа снова буква или цифра.
  while (source[end] === "-" && isWordChar(source[end + 1])) {
    end += 1;
    while (end < source.length && isWordChar(source[end])) end += 1;
  }
  if (end - start < 2) return null;
  return { start, end };
}

/**
 * Все вхождения слова по границам — для скрытия того, что ПД не считается.
 *
 * Находок у обычного слова нет, поэтому опираемся на сам текст: «кот» не
 * должен находиться внутри «который», а «карта-1» остаётся одним словом.
 */
export function wordOccurrences(
  text: string,
  word: string,
): { start: number; end: number }[] {
  const source = String(text ?? "");
  const needle = String(word ?? "");
  if (!source || !needle) return [];
  const found: { start: number; end: number }[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(needle, from);
    if (at < 0) break;
    if (!isWordChar(source[at - 1]) && !isWordChar(source[at + needle.length])) {
      found.push({ start: at, end: at + needle.length });
    }
    from = at + 1;
  }
  return found;
}
