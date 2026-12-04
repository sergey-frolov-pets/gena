/**
 * Подложка поля ввода: где в тексте стоят токены.
 *
 * У textarea нельзя покрасить часть текста, поэтому под полем живёт слой
 * с тем же шрифтом и переносами: он и рисует фон под словами-токенами.
 * В режиме «значения» подсвечиваем место, которое токен занимает после
 * расшифровки, — иначе человек не видит, какие слова уже под защитой.
 *
 * Модуль чистый: подстановку значений передаём функцией, чтобы не тянуть
 * хранилище справочника в тесты и в другие экраны.
 */

import { tokenSpans } from "./occurrences";
import { normalizeTokenName } from "@/domain/token/format";

export interface HighlightSegment {
  text: string;
  /** Слово — токен (в режиме значений — его расшифровка на месте токена). */
  token: boolean;
  /** Значение справочника ещё открытым текстом: его можно заменить или отклонить. */
  offer?: boolean;
  /** Найденное моделью/правилами ПД: решение ещё не принято, подсветка отдельная. */
  candidate?: boolean;
  /** Ручная пометка фрагмента (выделение), ещё не скрыт. */
  manual?: boolean;
  /** Игнор сессии: третий цвет, в ⟨N⟩ и в блокировку send не входит. */
  ignored?: boolean;
  /** Токен создан автоскрытием (`source: "auto"`), а не человеком. */
  auto?: boolean;
  /** Общий токен (виден во всех диалогах) — свой цвет подсветки. */
  shared?: boolean;
}

/** Кусок «значение в тексте»: справочник (`offer`) или находка щита (`candidate`). */
export interface MarkSpan {
  start: number;
  end: number;
  /** `candidate` — находка щита ПД, `offer` (по умолчанию) — значение справочника. */
  kind?: "offer" | "candidate";
  /** Имя записи справочника (у находки щита его нет). */
  name?: string;
  /** Ручное выделение (другой цвет). */
  manual?: boolean;
  /** Игнор сессии (третий цвет). */
  ignored?: boolean;
}

/**
 * Куски пометки вне `⟦токен⟧`: пересечение с токеном больше не глотает
 * всю находку — подсвечиваем «100 рублей» и почту вокруг уже скрытого имени.
 */
export function markPiecesOutsideTokens(
  start: number,
  end: number,
  tokens: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  if (!(end > start)) return [];
  const overlapping = tokens
    .filter((token) => token.start < end && token.end > start)
    .slice()
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (overlapping.length === 0) return [{ start, end }];
  const pieces: { start: number; end: number }[] = [];
  let cursor = start;
  for (const token of overlapping) {
    const edge = Math.min(token.start, end);
    if (cursor < edge) pieces.push({ start: cursor, end: edge });
    cursor = Math.max(cursor, token.end);
    if (cursor >= end) break;
  }
  if (cursor < end) pieces.push({ start: cursor, end });
  return pieces;
}

/**
 * Разбить черновик на куски «обычный текст / токен».
 *
 * `showValues` — поле показывает значения: токен заменяем его расшифровкой
 * через `restore`. Третьим аргументом идут имя токена и номер его вхождения
 * среди одноимённых: расшифровка может зависеть от места («вклада ВТБ» в одном
 * месте и «вклад ВТБ» в другом), поэтому одной функции «токен → значение»
 * недостаточно. Сумма текстов всегда равна видимому тексту поля.
 *
 * `isAuto` отвечает, создан ли токен автоскрытием: такие подсвечиваем другим
 * цветом, чтобы человек видел, что защиту поставила программа, а не он.
 * `isShared` — общий токен: ещё один цвет, чтобы общие отличались от
 * привязанных к диалогу.
 */
export function highlightSegments(
  tokenText: string,
  showValues: boolean,
  restore: (text: string, name: string, index: number) => string,
  marks: readonly MarkSpan[] = [],
  isAuto?: (name: string) => boolean,
  isShared?: (name: string) => boolean,
): HighlightSegment[] {
  const source = String(tokenText ?? "");
  const tokens = tokenSpans(source);
  const spans: {
    start: number;
    end: number;
    token: boolean;
    candidate: boolean;
    manual?: boolean;
    ignored?: boolean;
  }[] = [];
  for (const span of tokens) {
    spans.push({ start: span.start, end: span.end, token: true, candidate: false });
  }
  for (const mark of marks) {
    if (mark.end <= mark.start) continue;
    for (const piece of markPiecesOutsideTokens(mark.start, mark.end, tokens)) {
      spans.push({
        start: piece.start,
        end: piece.end,
        token: false,
        candidate: mark.kind === "candidate",
        manual: mark.manual === true,
        ignored: mark.ignored === true,
      });
    }
  }
  spans.sort((a, b) => a.start - b.start || Number(b.token) - Number(a.token));
  const segments: HighlightSegment[] = [];
  const counters = new Map<string, number>();
  let last = 0;
  for (const span of spans) {
    if (span.start < last) {
      // Пересечение с уже подсвеченным: подсветка не должна наползать сама
      // на себя, поэтому кусок обрезаем по концу предыдущего.
      if (span.end <= last) continue;
      span.start = last;
    }
    if (span.start > last) {
      segments.push({ text: source.slice(last, span.start), token: false });
    }
    const raw = source.slice(span.start, span.end);
    if (!span.token) {
      if (raw) {
        if (span.candidate) {
          segments.push({
            text: raw,
            token: false,
            candidate: true,
            ...(span.manual ? { manual: true } : {}),
            ...(span.ignored ? { ignored: true } : {}),
          });
        } else {
          segments.push({ text: raw, token: false, offer: true });
        }
      }
    } else {
      const name = normalizeTokenName(raw.slice(1, -1));
      const key = name.toLocaleLowerCase();
      const index = counters.get(key) ?? 0;
      counters.set(key, index + 1);
      const text = showValues ? String(restore(raw, name, index) ?? "") : raw;
      if (text) {
        const auto = isAuto ? isAuto(name) === true : false;
        const shared = isShared ? isShared(name) === true : false;
        segments.push({
          text,
          token: true,
          ...(auto ? { auto: true } : {}),
          ...(shared ? { shared: true } : {}),
        });
      }
    }
    last = span.end;
  }
  if (last < source.length) {
    segments.push({ text: source.slice(last), token: false });
  }
  return segments;
}

/** Видимый текст, который должен получиться из этих кусков. */
export function segmentsText(segments: readonly HighlightSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}

function escapeChat(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Текст сообщения с подсветкой токенов и ещё не заменённых значений.
 *
 * Спан переживает markdown: класс `md-*`, координаты — в исходном тексте,
 * чтобы клик в ленте открыл то же облачко, что и клик в поле ввода.
 */
export function markChatHtml(
  tokenText: string,
  showValues: boolean,
  restore: (raw: string, name: string, index: number) => string,
  spans: readonly MarkSpan[] = [],
  isAuto?: (name: string) => boolean,
  isShared?: (name: string) => boolean,
): string {
  const source = String(tokenText ?? "");
  const tokens = tokenSpans(source);
  const marks: {
    start: number;
    end: number;
    token: boolean;
    candidate: boolean;
    manual?: boolean;
    ignored?: boolean;
    name: string;
  }[] = [];
  for (const span of tokens) {
    const raw = source.slice(span.start, span.end);
    const name = normalizeTokenName(raw.slice(1, -1));
    marks.push({ start: span.start, end: span.end, token: true, candidate: false, name });
  }
  for (const span of spans) {
    if (span.end <= span.start) continue;
    for (const piece of markPiecesOutsideTokens(span.start, span.end, tokens)) {
      marks.push({
        start: piece.start,
        end: piece.end,
        token: false,
        candidate: span.kind === "candidate",
        manual: span.manual === true,
        ignored: span.ignored === true,
        name: span.kind === "candidate" ? "" : (span.name ?? source.slice(piece.start, piece.end)),
      });
    }
  }
  marks.sort((a, b) => a.start - b.start || Number(b.token) - Number(a.token));
  const counters = new Map<string, number>();
  let html = "";
  let last = 0;
  for (const span of marks) {
    if (span.start < last) continue;
    if (span.start > last) html += escapeChat(source.slice(last, span.start));
    const raw = source.slice(span.start, span.end);
    let text = raw;
    if (span.token && showValues) {
      const key = span.name.toLocaleLowerCase();
      const index = counters.get(key) ?? 0;
      counters.set(key, index + 1);
      text = String(restore(raw, span.name, index) ?? "");
    }
    const classes = [span.token ? "md-token" : span.candidate ? "md-candidate" : "md-offer"];
    if (span.token && isAuto && isAuto(span.name) === true) classes.push("is-auto");
    if (span.token && isShared && isShared(span.name) === true) classes.push("is-shared");
    if (span.candidate && span.manual) classes.push("is-manual");
    if (span.candidate && span.ignored) classes.push("is-ignored");
    const name = escapeChat(span.name);
    html += `<span class="${classes.join(" ")}" data-name="${name}" data-start="${span.start}" data-end="${span.end}">${escapeChat(text)}</span>`;
    last = span.end;
  }
  if (last < source.length) html += escapeChat(source.slice(last));
  return html;
}
