/**
 * Находки щита в корпусе диалога: хиты, навигация по open, ручное выделение.
 *
 * После проверки ПД каждая находка становится `FindingHit` с источником
 * (композер или сообщение), статусом и происхождением. Nav `⟨ N ⟩` и блок
 * отправки смотрят только на `open`; игнор сессии сразу ставит `ignored`
 * и в N не входит. Модуль чистый: хранилище и UI не трогаем.
 */

import type { FindingType } from "@/domain/privacy/detect";

/** Откуда взята находка: черновик или сообщение ленты. */
export type FindingHitSource = "composer" | "message";

/** Кто породил хит: детектор или ручное выделение. */
export type FindingHitOrigin = "auto" | "manual";

/** Жизненный цикл хита в панели и подсветке. */
export type FindingHitStatus = "open" | "ignored" | "tokenized";

/**
 * Одна подсвеченная находка после щита или ручного выделения.
 *
 * `id` стабилен для диапазона в источнике: повторный щит и смена статуса
 * не ломают выбранный хит в панели.
 */
export interface FindingHit {
  id: string;
  source: FindingHitSource;
  messageId?: string;
  start: number;
  end: number;
  value: string;
  type?: FindingType;
  origin: FindingHitOrigin;
  status: FindingHitStatus;
}

/** Минимальный спан детектора: координаты и опциональный тип. */
export interface FindingSpan {
  start: number;
  end: number;
  type?: FindingType;
  value?: string;
}

export interface BuildHitsOptions {
  /** Игнор по точной форме: «8 999» и «8999» — разные решения. */
  isIgnored: (raw: string) => boolean;
  source: FindingHitSource;
  messageId?: string;
  /** По умолчанию авто-находки щита. */
  origin?: FindingHitOrigin;
}

/** Стабильный id диапазона: source + message + [start, end). */
export function hitId(
  source: FindingHitSource,
  messageId: string | undefined,
  start: number,
  end: number,
): string {
  return `${source}:${messageId ?? ""}:${start}:${end}`;
}

/**
 * Собрать хиты из находок детектора.
 *
 * Пустые спаны (`end <= start`) пропускаем. Игнорированная форма сразу
 * получает `ignored`, иначе `open`. Значение берём из текста по координатам.
 */
export function buildHitsFromFindings(
  text: string,
  findings: readonly FindingSpan[],
  opts: BuildHitsOptions,
): FindingHit[] {
  const sourceText = String(text ?? "");
  const origin: FindingHitOrigin = opts.origin ?? "auto";
  const hits: FindingHit[] = [];
  for (const finding of findings) {
    let start = Math.trunc(finding.start);
    let end = Math.trunc(finding.end);
    if (!(end > start)) continue;
    // Обрезаем пробелы по краям: иначе подсветка захватывает буквы соседей.
    const sliced = sourceText.slice(start, end);
    const lead = sliced.length - sliced.trimStart().length;
    const trail = sliced.length - sliced.trimEnd().length;
    start += lead;
    end -= trail;
    if (!(end > start)) continue;
    const raw = sourceText.slice(start, end) || String(finding.value ?? "").trim();
    if (!raw) continue;
    const hit: FindingHit = {
      id: hitId(opts.source, opts.messageId, start, end),
      source: opts.source,
      start,
      end,
      value: raw,
      origin,
      status: opts.isIgnored(raw) ? "ignored" : "open",
    };
    if (opts.messageId !== undefined) hit.messageId = opts.messageId;
    if (finding.type) hit.type = finding.type;
    hits.push(hit);
  }
  return hits;
}

/** Хиты со статусом `open` — в том же порядке, что и исходный список. */
export function openHits(hits: readonly FindingHit[]): FindingHit[] {
  return hits.filter((hit) => hit.status === "open");
}

/**
 * Хит композера под кареткой (тап по подсветке).
 *
 * Диапазон `[start, end)`: если каретка стоит ровно после слова (`at === end`),
 * как часто бывает при тапе, берём этот хит. Иначе пробуем символ слева —
 * тот же приём, что у облачка справочника.
 */
export function composerHitAtCaret(
  hits: readonly FindingHit[],
  caret: number,
): FindingHit | null {
  const at = Math.max(0, Math.trunc(caret) || 0);
  const usable = hits.filter(
    (hit) => hit.source === "composer" && hit.status !== "tokenized" && hit.end > hit.start,
  );
  const atPos = (pos: number): FindingHit | null =>
    usable.find((hit) => hit.start <= pos && pos < hit.end) ?? null;
  // Сначала каретка внутри [start, end); тап часто ставит её после слова.
  return atPos(at) ?? (at > 0 ? atPos(at - 1) : null) ?? usable.find((hit) => hit.end === at) ?? null;
}

/** Сколько open-хитов: число в `⟨ N ⟩` и порог модалки send. */
export function openCount(hits: readonly FindingHit[]): number {
  return openHits(hits).length;
}

function openIndices(hits: readonly FindingHit[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < hits.length; i += 1) {
    if (hits[i]?.status === "open") indices.push(i);
  }
  return indices;
}

/**
 * Следующий open после `currentIndex` (с зацикливанием).
 * Нет open — `-1`. Индекс — в полном массиве хитов, не среди open.
 */
export function nextOpenIndex(hits: readonly FindingHit[], currentIndex: number): number {
  const opens = openIndices(hits);
  if (!opens.length) return -1;
  const at = Math.trunc(currentIndex);
  const after = opens.find((index) => index > at);
  return after ?? opens[0]!;
}

/**
 * Предыдущий open до `currentIndex` (с зацикливанием).
 * Нет open — `-1`.
 */
export function prevOpenIndex(hits: readonly FindingHit[], currentIndex: number): number {
  const opens = openIndices(hits);
  if (!opens.length) return -1;
  const at = Math.trunc(currentIndex);
  for (let i = opens.length - 1; i >= 0; i -= 1) {
    const index = opens[i]!;
    if (index < at) return index;
  }
  return opens[opens.length - 1]!;
}

function sameRange(
  hit: FindingHit,
  manual: { source: FindingHitSource; messageId?: string; start: number; end: number },
): boolean {
  return (
    hit.source === manual.source &&
    (hit.messageId ?? undefined) === (manual.messageId ?? undefined) &&
    hit.start === manual.start &&
    hit.end === manual.end
  );
}

/**
 * Добавить или заменить ручной open-хит на диапазоне.
 *
 * То же место (source + messageId + [start, end)) — замена: авто уступает
 * ручному, статус снова `open`. Пустой диапазон не меняет список.
 */
export function mergeManualHit(
  hits: readonly FindingHit[],
  manual: {
    source: FindingHitSource;
    messageId?: string;
    start: number;
    end: number;
    value: string;
  },
): FindingHit[] {
  const start = Math.trunc(manual.start);
  const end = Math.trunc(manual.end);
  if (!(end > start)) return [...hits];
  const value = String(manual.value ?? "");
  if (!value) return [...hits];

  const next: FindingHit = {
    id: hitId(manual.source, manual.messageId, start, end),
    source: manual.source,
    start,
    end,
    value,
    origin: "manual",
    status: "open",
  };
  if (manual.messageId !== undefined) next.messageId = manual.messageId;

  const index = hits.findIndex((hit) => sameRange(hit, { ...manual, start, end }));
  if (index >= 0) {
    const copy = hits.slice();
    copy[index] = next;
    return copy;
  }

  const insertAt = hits.findIndex((hit) => {
    if (hit.source !== manual.source) return false;
    if ((hit.messageId ?? undefined) !== (manual.messageId ?? undefined)) return false;
    return hit.start > start;
  });
  if (insertAt < 0) return [...hits, next];
  return [...hits.slice(0, insertAt), next, ...hits.slice(insertAt)];
}

/** Сменить статус хита по id; неизвестный id — список без изменений. */
export function setHitStatus(
  hits: readonly FindingHit[],
  id: string,
  status: FindingHitStatus,
): FindingHit[] {
  let changed = false;
  const next = hits.map((hit) => {
    if (hit.id !== id) return hit;
    if (hit.status === status) return hit;
    changed = true;
    return { ...hit, status };
  });
  return changed ? next : [...hits];
}

/** Замена в координатах исходного текста: [start, end) → insertLen символов. */
export interface HitReplacement {
  start: number;
  end: number;
  insertLen: number;
}

/**
 * Спаны → замены с обрезкой краёв пробелов, как в planCandidateMask.
 *
 * Пересекающиеся/наезжающие спаны пропускаем (cursor вперёд только по
 * принятым). Пустые после trim не входят в список.
 */
export function replacementsFromSpans(
  text: string,
  spans: readonly { start: number; end: number }[],
  insertLen: number,
): HitReplacement[] {
  const source = String(text ?? "");
  const out: HitReplacement[] = [];
  const ordered = [...spans]
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const span of ordered) {
    if (span.start < cursor) continue;
    const raw = source.slice(span.start, span.end);
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    const from = span.start + lead;
    const to = span.end - trail;
    if (!(to > from)) continue;
    out.push({ start: from, end: to, insertLen });
    cursor = to;
  }
  return out;
}

/**
 * Все точные вхождения `value` в тексте (тип person — fallback без детектора).
 *
 * Нужен, когда findingsOfValue пуст, а confirm всё равно маскирует «все».
 */
export function collectExactSpans(
  text: string,
  value: string,
  type: FindingType = "person",
): Array<{ start: number; end: number; type: FindingType }> {
  const source = String(text ?? "");
  const needle = String(value ?? "");
  const spans: Array<{ start: number; end: number; type: FindingType }> = [];
  if (!needle) return spans;
  let from = 0;
  while (from <= source.length) {
    const at = source.indexOf(needle, from);
    if (at < 0) break;
    spans.push({ start: at, end: at + needle.length, type });
    from = at + needle.length;
  }
  return spans;
}

export interface RemapHitsResult {
  hits: FindingHit[];
  /** Старый id → новый (только сдвинутые composer-хиты). */
  idMap: Map<string, string>;
}

/**
 * После маскировки сдвинуть координаты оставшихся composer-хитов.
 *
 * Иначе подсветка «сползает»: текст стал короче/длиннее из‑за `⟦имя⟧`,
 * а start/end у соседей остались от старого черновика. Пересечения с
 * заменами помечаем `tokenized`. Сообщения ленты не трогаем.
 */
export function remapComposerHits(
  hits: readonly FindingHit[],
  replacements: readonly HitReplacement[],
): RemapHitsResult {
  const ordered = [...replacements]
    .filter((item) => item.end > item.start)
    .sort((a, b) => a.start - b.start);
  if (!ordered.length) return { hits: [...hits], idMap: new Map() };

  const idMap = new Map<string, string>();
  const next = hits.map((hit) => {
    if (hit.source !== "composer") return hit;

    for (const rep of ordered) {
      if (!(hit.end <= rep.start || hit.start >= rep.end)) {
        return hit.status === "tokenized" ? hit : { ...hit, status: "tokenized" as const };
      }
    }

    let delta = 0;
    for (const rep of ordered) {
      if (rep.end <= hit.start) delta += rep.insertLen - (rep.end - rep.start);
      else break;
    }
    if (delta === 0) return hit;
    const start = hit.start + delta;
    const end = hit.end + delta;
    const id = hitId(hit.source, hit.messageId, start, end);
    if (id !== hit.id) idMap.set(hit.id, id);
    return { ...hit, start, end, id };
  });
  return { hits: next, idMap };
}

/** Применить карту id к подсказкам имён после remap. */
export function remapSuggestedByHit(
  suggested: ReadonlyMap<string, string>,
  idMap: ReadonlyMap<string, string>,
): Map<string, string> {
  if (!idMap.size) return new Map(suggested);
  const next = new Map<string, string>();
  for (const [id, name] of suggested) {
    next.set(idMap.get(id) ?? id, name);
  }
  return next;
}

export interface PanelChipsInput {
  suggestedName?: string;
  nameBases?: readonly string[];
  dialogTokenNames?: readonly string[];
}

/**
 * Подсказки имён только для живых хитов.
 *
 * После слёта черновика хиты обнуляют, а `suggestedByHit` раньше жил дальше —
 * `почта1` залипал в taken, чипы давали `почта2`, а выбрать `почта1` было нельзя.
 */
export function liveSuggestedNames(
  hits: readonly { id: string }[],
  suggested: ReadonlyMap<string, string>,
): string[] {
  const live = new Set(hits.map((hit) => hit.id));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const [id, name] of suggested) {
    if (!live.has(id)) continue;
    const trimmed = String(name ?? "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Две строки чипов панели имени.
 *
 * `row1` — suggested, затем **новые** основы справочника по алфавиту
 * (уже с номером снаружи, через `suggestBaseNames`);
 * `row2` — уже занятые / токены диалога в переданном порядке (молодые слева).
 *
 * Имя из диалога не прячем из row2 только потому, что оно совпало с основой
 * в row1: иначе «сумма1»/«почта1», уже занятые, пропадали из пунктирного ряда.
 * Дубль только с suggested: он уже в первой строке как главное действие.
 */
export function panelChips(input: PanelChipsInput): { row1: string[]; row2: string[] } {
  const suggested = String(input.suggestedName ?? "").trim();
  const suggestedKey = suggested.toLocaleLowerCase();

  const dialogNames: string[] = [];
  const dialogKeys = new Set<string>();
  for (const raw of input.dialogTokenNames ?? []) {
    const name = String(raw ?? "").trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    if (dialogKeys.has(key)) continue;
    dialogKeys.add(key);
    dialogNames.push(name);
  }

  const row1: string[] = [];
  const row1Keys = new Set<string>();
  const pushRow1 = (raw: string | undefined): void => {
    const name = String(raw ?? "").trim();
    if (!name) return;
    const key = name.toLocaleLowerCase();
    if (row1Keys.has(key)) return;
    row1Keys.add(key);
    row1.push(name);
  };

  pushRow1(suggested);
  const bases = [...(input.nameBases ?? [])]
    .map((item) => String(item ?? "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  for (const base of bases) {
    // Занятое имя диалога — во второй строке (пунктир), не среди «новых» основ.
    if (dialogKeys.has(base.toLocaleLowerCase())) continue;
    pushRow1(base);
  }

  const row2: string[] = [];
  for (const name of dialogNames) {
    if (suggestedKey && name.toLocaleLowerCase() === suggestedKey) continue;
    row2.push(name);
  }

  return { row1, row2 };
}

/**
 * Подсказки имени при печати: из основ справочника и токенов диалога.
 * Пустой ввод — пустой список (чипы и так видны).
 */
export function nameSuggestions(
  query: string,
  bases: readonly string[],
  dialogNames: readonly string[],
  limit = 12,
): string[] {
  const needle = String(query ?? "").trim().toLocaleLowerCase();
  if (!needle) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const consider = (raw: string | undefined): void => {
    const name = String(raw ?? "").trim();
    if (!name || seen.has(name)) return;
    const lower = name.toLocaleLowerCase();
    // Точное совпадение не подсказываем: имя уже набрано целиком.
    if (lower === needle || !lower.includes(needle)) return;
    seen.add(name);
    out.push(name);
  };
  for (const name of bases) {
    consider(name);
    if (out.length >= limit) return out;
  }
  for (const name of dialogNames) {
    consider(name);
    if (out.length >= limit) return out;
  }
  return out;
}
