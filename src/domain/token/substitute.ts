/**
 * Движок подстановки: значения справочника ↔ токены.
 *
 * Что умеет:
 *  - значения из нескольких слов («вклад ВТБ в Альфа-Банке»);
 *  - разные написания одного значения — падежи, сокращения, обратный порядок
 *    слов — задаются в `variants` записи, поэтому морфология здесь не гадает;
 *  - регистр по умолчанию не важен, но запись может попросить обратное:
 *    `caseSensitive: true` — тогда «ВТБ» и «втб» для неё разные написания;
 *    флаг живёт в токене, а не в диалоге и не в серии замен;
 *  - невидимые различия написания (неразрывный пробел, двойной пробел, перенос
 *    строки, «ё», длинное тире, составная «й») и группировка цифр в номерах
 *    совпадению не мешают;
 *  - самое длинное совпадение выигрывает, уже стоящие токены не оборачиваются
 *    повторно — повторный проход идемпотентен.
 */

import {
  TOKEN_CLOSE,
  TOKEN_OPEN,
  formatToken,
  normalizeTokenForms,
  parseTokens,
  tokenNameKey,
} from "./format";
import { foldText, type FoldedText } from "./fold";

export interface TokenSource {
  name: string;
  value: string;
  variants?: string[];
  /** Учитывать регистр при поиске написаний этой записи. */
  caseSensitive?: boolean;
}

export interface SubstitutionResult {
  text: string;
  /** Сколько вхождений заменили — для счётчика в интерфейсе. */
  hits: number;
}

interface Needle {
  /** Написание в исходном регистре. */
  raw: string;
  /** Свёрнутые символы написания (см. `fold.ts`): регистр уже учтён. */
  chars: string[];
  /**
   * Цифры значения без разделителей — для телефонов, счетов и сумм: их пишут
   * то слитно, то группами. Нет поля — совпадать должно всё написание.
   */
  digits?: string;
  /** Знак валюты в конце значения: в тексте он уходит вместе с цифрами. */
  currency?: string;
  name: string;
  caseSensitive: boolean;
}

const WORD = /[\p{L}\p{N}]/u;
/** Разделители внутри номера: не больше двух подряд («8 (999) 123»). */
const DIGIT_SEPARATOR = /[ ().-]/;
const CURRENCY = /[₽$€£¥₸₴]$/;

/** Минимальная длина значения: одна буква даёт слишком много ложных замен. */
const MIN_NEEDLE = 2;
/** С какой длины последовательность цифр узнаётся в любой группировке. */
const MIN_DIGITS = 7;
/** Короткая сумма узнаётся в любой группировке только вместе со знаком валюты. */
const MIN_CURRENCY_DIGITS = 3;

/** Цифровые написания значения; пусто — значение не номер и не сумма. */
function digitForms(raw: string): { digits: string; currency?: string }[] {
  if (/\p{L}/u.test(raw)) return [];
  const currency = CURRENCY.exec(raw)?.[0];
  const body = currency ? raw.slice(0, -currency.length).trim() : raw;
  // Запятая и прочие знаки — дробная часть или перечисление, а не номер.
  if (!/^\+?[\d ().\u2010-\u2015-]+$/.test(body)) return [];
  const digits = body.replace(/\D+/g, "");
  if (digits.length < (currency ? MIN_CURRENCY_DIGITS : MIN_DIGITS)) return [];
  if (currency) return [{ digits, currency }];
  // Российский номер: +7, 8 и запись без кода страны — один и тот же телефон.
  if (digits.length === 11 && /^[78]9/.test(digits)) {
    const tail = digits.slice(1);
    return [{ digits: `7${tail}` }, { digits: `8${tail}` }, { digits: tail }];
  }
  return [{ digits }];
}

/** Собрать написания значений: само значение плюс `variants`, длинные — первыми. */
export function buildNeedles(entries: readonly TokenSource[]): Needle[] {
  const map = new Map<string, Needle>();
  for (const entry of entries) {
    const name = String(entry.name ?? "").trim();
    if (!name) continue;
    const caseSensitive = entry.caseSensitive === true;
    const variants = [entry.value, ...(entry.variants ?? [])];
    for (const variant of variants) {
      const raw = String(variant ?? "").replace(/\s+/g, " ").trim();
      if (raw.length < MIN_NEEDLE) continue;
      // Значение со скобками токена сломает разбор — такое пропускаем.
      if (raw.includes(TOKEN_OPEN) || raw.includes(TOKEN_CLOSE)) continue;
      const folded = foldText(raw);
      const chars = caseSensitive ? folded.cased : folded.lower;
      if (chars.length < MIN_NEEDLE) continue;
      // Запись с учётом регистра не должна вытеснять соседнюю без учёта.
      const key = `${caseSensitive ? "c" : "i"}|${chars.join("")}`;
      if (!map.has(key)) map.set(key, { raw, chars, name, caseSensitive });
      for (const form of digitForms(raw)) {
        const digitKey = `d|${form.digits}|${form.currency ?? ""}`;
        if (map.has(digitKey)) continue;
        map.set(digitKey, { raw, chars: [...form.digits], ...form, name, caseSensitive: false });
      }
    }
  }
  return [...map.values()].sort(
    (a, b) =>
      b.chars.length - a.chars.length ||
      Number(a.digits !== undefined) - Number(b.digits !== undefined) ||
      a.raw.localeCompare(b.raw),
  );
}

/** Граница слова между свёрнутыми символами: подчёркивание разметки — граница. */
function isWordAt(folded: FoldedText, index: number): boolean {
  const char = folded.cased[index];
  return char !== undefined && WORD.test(char);
}

/** Конец совпадения (свёрнутый индекс) либо -1. */
function matchLiteral(folded: FoldedText, at: number, needle: Needle): number {
  const source = needle.caseSensitive ? folded.cased : folded.lower;
  const end = at + needle.chars.length;
  if (end > source.length) return -1;
  for (let k = 0; k < needle.chars.length; k += 1) {
    if (source[at + k] !== needle.chars[k]) return -1;
  }
  return end;
}

function matchDigits(folded: FoldedText, at: number, needle: Needle): number {
  const source = folded.cased;
  const digits = needle.digits as string;
  let i = at;
  if (source[i] === "+") i += 1;
  let opened = 0;
  if (source[i] === "(") {
    opened = 1;
    i += 1;
  }
  if (source[i] !== digits[0]) return -1;
  for (let k = 0; k < digits.length; k += 1) {
    let gap = 0;
    while (k > 0 && gap < 2 && source[i] !== undefined && DIGIT_SEPARATOR.test(source[i])) {
      if (source[i] === "(") opened += 1;
      if (source[i] === ")") opened -= 1;
      i += 1;
      gap += 1;
    }
    if (source[i] !== digits[k]) return -1;
    i += 1;
  }
  // Скобка вокруг всего номера в номер не входит.
  if (opened !== 0) return -1;
  if (!needle.currency) return i;
  if (source[i] === " " && source[i + 1] === needle.currency) return i + 2;
  if (source[i] === needle.currency) return i + 1;
  // Длинное число узнаём и без знака валюты, короткое — только с ним.
  return digits.length >= MIN_DIGITS ? i : -1;
}

interface ValueHit {
  start: number;
  end: number;
  name: string;
}

/** Все значения справочника в куске текста без токенов, слева направо. */
function scanValues(text: string, index: Map<string, Needle[]>): ValueHit[] {
  const folded = foldText(text);
  const hits: ValueHit[] = [];
  let i = 0;
  while (i < folded.cased.length) {
    let next = i + 1;
    // Комбинированный символ мог развернуться в несколько — середину не режем.
    const inside = i > 0 && folded.start[i] === folded.start[i - 1];
    if (!inside) {
      for (const needle of index.get(folded.lower[i]) ?? []) {
        if (isWordAt(folded, i) && isWordAt(folded, i - 1)) break;
        const end = needle.digits !== undefined
          ? matchDigits(folded, i, needle)
          : matchLiteral(folded, i, needle);
        if (end < 0) continue;
        if (isWordAt(folded, end - 1) && isWordAt(folded, end)) continue;
        hits.push({ start: folded.start[i], end: folded.end[end - 1], name: needle.name });
        next = end;
        break;
      }
    }
    i = next;
  }
  return hits;
}

/** Написания по первому символу: длинный документ не сверяем со всем справочником. */
function indexNeedles(needles: readonly Needle[]): Map<string, Needle[]> {
  const index = new Map<string, Needle[]>();
  for (const needle of needles) {
    const first = needle.chars[0].toLowerCase();
    const keys = needle.digits !== undefined ? [first, "+", "("] : [first];
    for (const key of keys) {
      const list = index.get(key);
      if (list) list.push(needle);
      else index.set(key, [needle]);
    }
  }
  return index;
}

/**
 * Заменить значения на токены.
 *
 * `[[…]]` и `{{…}}` в тексте сначала приводятся к канону `⟦…⟧`.
 * Уже стоящие токены не меняются. Исключение — скобки с неизвестным именем,
 * внутри которых стоит само значение (`[[Иван Петров]]`): это не токен, и
 * пропустить его значило бы отдать значение агенту.
 *
 * `onHit` получает имя и исходное написание каждого заменённого вхождения —
 * по нему вызывающая сторона помнит, как значение выглядело до токенизации,
 * чтобы вернуть его в том же падеже и регистре.
 *
 * `knownNames` — имена, которые считаются токенами сверх переданных записей:
 * диалог ищет только свои значения, но чужой токен тоже токен.
 */
export function valuesToTokens(
  text: string,
  entries: readonly TokenSource[],
  onHit?: HitListener,
  knownNames: readonly string[] = [],
): SubstitutionResult {
  return createMasker(entries, knownNames)(text, onHit);
}

type HitListener = (hit: { name: string; form: string }) => void;

/** Подстановка с готовым указателем написаний: история не строит его на каждое сообщение. */
export type Masker = (text: string, onHit?: HitListener) => SubstitutionResult;

export function createMasker(
  entries: readonly TokenSource[],
  knownNames: readonly string[] = [],
): Masker {
  const known = new Set([...entries.map((entry) => entry.name), ...knownNames].map(tokenNameKey));
  const isKnown = (name: string): boolean => known.has(tokenNameKey(name));
  const index = indexNeedles(buildNeedles(entries));
  return (text, onHit) => maskText(text, index, isKnown, onHit);
}

function maskText(
  text: string,
  index: Map<string, Needle[]>,
  isKnown: (name: string) => boolean,
  onHit?: HitListener,
): SubstitutionResult {
  const source = normalizeTokenForms(text ?? "", isKnown);
  if (!source) return { text: "", hits: 0 };
  if (index.size === 0) return { text: source, hits: 0 };

  let hits = 0;
  const replace = (part: string): string => {
    let out = "";
    let from = 0;
    for (const hit of scanValues(part, index)) {
      out += part.slice(from, hit.start) + formatToken(hit.name);
      onHit?.({ name: hit.name, form: part.slice(hit.start, hit.end) });
      from = hit.end;
      hits += 1;
    }
    return out + part.slice(from);
  };

  let out = "";
  let from = 0;
  for (const token of parseTokens(source)) {
    out += replace(source.slice(from, token.start));
    const before = hits;
    const inner = isKnown(token.name) ? "" : replace(token.raw.slice(1, -1));
    out += hits > before ? inner : token.raw;
    from = token.end;
  }
  out += replace(source.slice(from));
  return { text: out, hits };
}

/** Сколько раз значения справочника встречаются в тексте (без изменения текста). */
export function countValueHits(text: string, entries: TokenSource[]): number {
  return valuesToTokens(text, entries).hits;
}

export interface OfferSpan {
  start: number;
  end: number;
  name: string;
}

/**
 * Места, где значение справочника ещё написано открытым текстом.
 *
 * Те же иголки, что и при отправке: значение, варианты и падежи, если их
 * уже дописали в `variants`. Готовый ⟦токен⟧ не предлагаем заново.
 * Координаты — в исходной строке, без переписывания скобок.
 */
export function findOfferSpans(text: string, entries: readonly TokenSource[]): OfferSpan[] {
  const source = String(text ?? "");
  if (!source) return [];
  const needles = buildNeedles(entries);
  if (needles.length === 0) return [];
  const index = indexNeedles(needles);
  const found: OfferSpan[] = [];
  const scan = (from: number, to: number): void => {
    for (const hit of scanValues(source.slice(from, to), index)) {
      found.push({ start: from + hit.start, end: from + hit.end, name: hit.name });
    }
  };
  let from = 0;
  for (const token of parseTokens(source)) {
    scan(from, token.start);
    from = token.end;
  }
  scan(from, source.length);
  return found;
}
