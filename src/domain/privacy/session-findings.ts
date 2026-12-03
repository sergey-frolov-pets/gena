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

export interface PanelChipsInput {
  suggestedName?: string;
  nameBases?: readonly string[];
  dialogTokenNames?: readonly string[];
}

/**
 * Две строки чипов панели имени.
 *
 * `row1` — уникальные непустые `[suggested, ...bases]` (основы уже с номером
 * снаружи, через `suggestBaseNames`);
 * `row2` — токены диалога без тех, что уже в первой строке.
 */
export function panelChips(input: PanelChipsInput): { row1: string[]; row2: string[] } {
  const row1: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (target: string[], raw: string | undefined): void => {
    const name = String(raw ?? "").trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    target.push(name);
  };

  pushUnique(row1, input.suggestedName);
  for (const base of input.nameBases ?? []) pushUnique(row1, base);

  const row2: string[] = [];
  for (const name of input.dialogTokenNames ?? []) pushUnique(row2, name);

  return { row1, row2 };
}
