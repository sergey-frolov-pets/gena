/**
 * Кандидаты автоподсветки ПД: имя, вхождения, игнор по форме.
 *
 * Детектор отдаёт находки поштучно, а человеку нужен список «что за слово и
 * под каким именем его скрыть». Здесь находки группируются по значению:
 * «1 200 ₽» и «1200 ₽» — одно имя, а разные формы одного значения решаются
 * вместе, одним нажатием («применяется сразу ко всем вхождениям»).
 *
 * Модуль чистый: справочник и база приходят аргументами, хранилище не трогаем.
 */

import {
  autoTokenName,
  autoWordName,
  tokenTypeOf,
  valueKey,
  type PlannedToken,
} from "@/domain/privacy/autotoken";
import { formatToken, normalizeTokenName, parseTokens, tokenNameKey } from "@/domain/token/format";
import type { Finding, FindingType } from "@/domain/privacy/detect";
import type { TokenEntry } from "@/lib/tokens/registry";
import type { TokenType } from "@/storage/types";

/** Одно подсвеченное слово: под каким именем его скрыть и сколько их. */
export interface Candidate {
  /** Ключ группы значений: одно имя на все формы одного значения. */
  key: string;
  /** Как значение написано в тексте (первое вхождение) — для облачка. */
  value: string;
  /** Предложенное имя токена: «сумма1», «телефон2». */
  name: string;
  type: FindingType;
  /** Первое вхождение: к нему ставим облачко и подпись. */
  start: number;
  end: number;
  /** Сколько вхождений этой группы в тексте. */
  count: number;
  /** Человек сказал «игнорировать» именно эту форму: подсветка остаётся. */
  ignored: boolean;
}

/**
 * Список кандидатов в порядке текста.
 *
 * `isIgnored` — предикат по точной форме значения: «8 999» и «8999» — разные
 * решения, поэтому хеш считается по сырому тексту, а не по ключу дедупа.
 */
export function buildCandidates(
  text: string,
  findings: readonly Finding[],
  entries: readonly TokenEntry[],
  taken: readonly string[],
  isIgnored: (raw: string) => boolean,
): Candidate[] {
  const source = String(text ?? "");
  const byValue = new Map<string, string>();
  for (const entry of entries) {
    const key = valueKey(entry.value);
    if (key && !byValue.has(key)) byValue.set(key, entry.name);
  }
  const names = [...taken, ...parseTokens(source).map((token) => token.name)];
  const groups = new Map<string, Candidate>();
  for (const finding of findings) {
    if (finding.end <= finding.start) continue;
    const raw = source.slice(finding.start, finding.end);
    const key = valueKey(raw || finding.value);
    if (!key) continue;
    const known = groups.get(key);
    if (known) {
      known.count += 1;
      known.ignored = known.ignored && isIgnored(raw);
      continue;
    }
    let name = byValue.get(key);
    if (!name) {
      name = autoTokenName(finding.type, names);
      names.push(name);
      byValue.set(key, name);
    }
    groups.set(key, {
      key,
      value: raw || finding.value,
      name,
      type: finding.type,
      start: finding.start,
      end: finding.end,
      count: 1,
      ignored: isIgnored(raw),
    });
  }
  return [...groups.values()].sort((a, b) => a.start - b.start);
}

/** Находка под кареткой: тап по подсвеченному слову открывает облачко. */
export function candidateAt(
  findings: readonly Finding[],
  caret: number,
): Finding | null {
  const at = Math.trunc(caret) || 0;
  for (const finding of findings) {
    if (finding.end <= finding.start) continue;
    if (at >= finding.start && at < finding.end) return finding;
  }
  return null;
}

/** Все находки того же значения: правка действует на все вхождения сразу. */
export function findingsOfValue(
  text: string,
  findings: readonly Finding[],
  sample: Finding,
): Finding[] {
  const key = valueKey(String(text ?? "").slice(sample.start, sample.end) || sample.value);
  if (!key) return [sample];
  return findings.filter((finding) => {
    const raw = String(text ?? "").slice(finding.start, finding.end);
    return valueKey(raw || finding.value) === key;
  });
}

export interface CandidateMaskPlan {
  /** Текст с токеном вместо всех вхождений. */
  text: string;
  /** Записи, которых ещё нет в справочнике. */
  create: PlannedToken[];
  /** Сколько вхождений закрыто. */
  hidden: number;
  /** Имя, под которым значение уходит в текст. */
  name: string;
}

function overlaps(
  span: { start: number; end: number },
  spans: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  return spans.some((other) => span.start < other.end && other.start < span.end);
}

/**
 * Замена всех вхождений значения на токен с выбранным именем.
 *
 * Имя приходит из облачка (его можно поменять через «Другое»). Если в диалоге
 * уже есть запись с этим значением, берём её имя: дубль «сумма1/сумма2» на одно
 * и то же число не нужен. Занятое чужим значением имя получает номер.
 */
export function planCandidateMask(
  text: string,
  spans: readonly { start: number; end: number; type?: FindingType }[],
  desiredName: string,
  type: TokenType,
  entries: readonly TokenEntry[],
  taken: readonly string[],
): CandidateMaskPlan {
  const source = String(text ?? "");
  const ordered = [...spans]
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
  const existing = parseTokens(source).map((token) => ({ start: token.start, end: token.end }));
  const first = ordered[0];
  if (!first) return { text: source, create: [], hidden: 0, name: "" };

  const sample = source.slice(first.start, first.end).trim();
  const key = valueKey(sample);
  /** То же значение или уже известный вариант написания. */
  const sameValue = entries.find(
    (entry) =>
      valueKey(entry.value) === key ||
      (entry.variants ?? []).some((item) => valueKey(item) === key),
  );
  /**
   * Человек явно выбрал имя существующего токена (чипа диалога): «Сергея»
   * к «Сергей» / «имя1» — не плодим имя2, а привязываем форму к той же записи.
   */
  const want = normalizeTokenName(desiredName || "");
  const byName = want
    ? entries.find((entry) => tokenNameKey(entry.name) === tokenNameKey(want))
    : undefined;
  const used = new Set([...taken, ...parseTokens(source).map((token) => token.name)].map(tokenNameKey));
  let name = normalizeTokenName(byName?.name || sameValue?.name || want || "");
  if (!name) name = first.type ? autoTokenName(first.type, [...used]) : autoWordName([...used]);
  /**
   * Явный выбор имени священен: «имя1» не перенумеровываем в «имя5», даже
   * если запись не попала в `entries`, а имя уже в `taken`. Создавать дубль
   * не будем — вызывающий привяжет форму к существующей записи.
   */
  const explicitPick = Boolean(want && tokenNameKey(want) === tokenNameKey(name));
  const nameTaken = used.has(tokenNameKey(name));
  if (!byName && !sameValue && nameTaken && !explicitPick) {
    const base = name.replace(/\d+$/, "") || name;
    let n = 2;
    while (used.has(tokenNameKey(`${base}${n}`)) && n < 1000) n += 1;
    name = `${base}${n}`;
  }

  const pieces: string[] = [];
  let cursor = 0;
  let hidden = 0;
  for (const span of ordered) {
    if (span.start < cursor) continue;
    if (overlaps(span, existing)) continue;
    // Края из пробелов не входят в токен — иначе подсветка/замена ест соседей.
    const raw = source.slice(span.start, span.end);
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    const from = span.start + lead;
    const to = span.end - trail;
    if (!(to > from)) continue;
    pieces.push(source.slice(cursor, from));
    pieces.push(formatToken(name));
    cursor = to;
    hidden += 1;
  }
  if (!hidden) return { text: source, create: [], hidden: 0, name };
  pieces.push(source.slice(cursor));
  // Запись уже есть (byName/sameValue) или имя занято в taken при явном
  // выборе — не создаём дубль; вызывающий привяжет форму к существующей.
  const reuse = Boolean(byName || sameValue || (explicitPick && nameTaken));
  return {
    text: pieces.join(""),
    create: reuse ? [] : [{ name, value: sample, type }],
    hidden,
    name,
  };
}

/** Тип записи справочника для находки: облачко создаёт токен того же вида. */
export function candidateTokenType(finding: Finding): TokenType {
  return tokenTypeOf(finding.type);
}
