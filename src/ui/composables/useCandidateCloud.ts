/**
 * Автоподсветка ПД в поле ввода: синие кандидаты и облачко решения.
 *
 * Тумблер «робот» включает режим: детектор ищет приватное, найденные слова
 * подсвечиваются синим. Тап по подсвеченному слову — облачко с предложенным
 * именем токена, «Другое» и «Игнорировать». Подписей над словами нет: до тапа
 * человек видит только подсветку, а имя узнаёт из облачка.
 *
 * Координаты считаются замером зеркала (`measureCaret`), как у облачка тапа
 * по значению: textarea не отдаёт карту символов.
 */

import { nextTick, ref, watch, type Ref } from "vue";
import { measureCaret, placeBubble } from "@/domain/token/caret-point";
import { candidateAt, type Candidate } from "@/domain/privacy/candidates";
import { valueKey, wordAt } from "@/domain/privacy/autotoken";
import type { Finding } from "@/domain/privacy/detect";

export interface CandidateCloudDeps {
  /** Черновик: в нём живут находки и позиции подсветки. */
  draft: Ref<string>;
  composerEl: () => HTMLTextAreaElement | null;
  /** Режим включён и диалог защищён. */
  enabled: () => boolean;
  /** Все находки текущего скана — по ним ищем слово под пальцем. */
  findings: () => readonly Finding[];
  /** Кандидаты (уже с именами и игнором) — из них берём имя для облачка. */
  candidates: () => readonly Candidate[];
  taken: () => readonly string[];
  /** Хеш формы игнорируется человеком именно в этом виде. */
  isIgnored: (raw: string) => boolean;
  /** Смещение черновика → видимого текста поля (режим значений). */
  visibleOffset: (offset: number) => number;
  /** Поле прокручено: облачко ставится по видимым координатам. */
  scroll: () => { left: number; top: number };
  /** Корень облачка: элемент или инстанс компонента. */
  el: () => unknown;
  compact: () => boolean;
  /** Скрыть значение: `name` — имя из облачка, `null` — предложенное. */
  apply: (finding: Finding, name: string | null) => void;
  /** Скрыть обычное слово, которое ПД не считается. */
  applyWord: (span: { start: number; end: number }, name: string) => void;
  /** «Игнорировать»: остаётся подсвеченным, но больше не предлагается. */
  ignore: (finding: Finding) => void;
  /** Вернуть в подсказки: та же форма снова решает человек. */
  restore: (finding: Finding) => void;
}

export function useCandidateCloud(deps: CandidateCloudDeps) {
  /** Находка, для которой открыто облачко. */
  const picked = ref<Finding | null>(null);
  /** Обычное слово под пальцем: находки нет, но скрыть его человек вправе. */
  const pickedWord = ref<{ start: number; end: number } | null>(null);
  const pickedName = ref("");
  const pickedIgnored = ref(false);
  const anchor = ref<{ left: number; top: number; below: boolean } | null>(null);

  /** Корень облачка: у компонента это инстанс, у обычного div — сам элемент. */
  function bubbleElement(): HTMLElement | null {
    const raw = deps.el();
    if (!raw) return null;
    if (raw instanceof HTMLElement) return raw;
    const holder = raw as { el?: unknown; $el?: unknown };
    const node = holder.el ?? holder.$el;
    return node instanceof HTMLElement ? node : null;
  }

  function close(): void {
    picked.value = null;
    pickedWord.value = null;
    anchor.value = null;
  }

  function spansOverlap(
    a: { start: number; end: number },
    b: { start: number; end: number },
  ): boolean {
    return a.start < b.end && b.start < a.end;
  }

  /** Между фрагментами только пробелы и знаки: тап по соседнему — диапазон. */
  function spansAdjacent(
    a: { start: number; end: number },
    b: { start: number; end: number },
  ): boolean {
    const gap = a.end <= b.start
      ? deps.draft.value.slice(a.end, b.start)
      : deps.draft.value.slice(b.end, a.start);
    return gap.length <= 3 && !/[\p{L}\p{N}]/u.test(gap);
  }

  /** Диапазон (слово или несколько соседних) — решение в панели над полем. */
  function openSpan(
    span: { start: number; end: number },
    name: string | null,
  ): void {
    picked.value = null;
    pickedWord.value = span;
    pickedName.value = name ?? "";
    pickedIgnored.value = false;
    anchor.value = null;
  }

  /** Два соседних куска — один диапазон от левого края до правого. */
  function joinSpans(
    a: { start: number; end: number },
    b: { start: number; end: number },
    name: string | null,
  ): void {
    openSpan({ start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) }, name);
  }

  /** Слово под кареткой: тап по подсвеченному кандидату. */
  function openAt(caret: number): boolean {
    if (!deps.enabled()) return false;
    const finding = candidateAt(deps.findings(), caret) ?? candidateAt(deps.findings(), caret - 1);

    // Решение уже открыто: тап по соседнему слову расширяет его до диапазона.
    const open = picked.value
      ? { start: picked.value.start, end: picked.value.end }
      : pickedWord.value;
    const word = wordAt(deps.draft.value, caret);
    if (open && word) {
      if (spansOverlap(open, word)) return true;
      if (spansAdjacent(open, word)) {
        joinSpans(open, word, pickedName.value || null);
        return true;
      }
    }

    if (!finding) return openWord(caret);
    const raw = deps.draft.value.slice(finding.start, finding.end);
    const group = deps.candidates().find((item) => item.key === valueKey(raw));
    if (pickedWord.value && spansAdjacent(pickedWord.value, finding)) {
      joinSpans(pickedWord.value, finding, group?.name ?? pickedName.value ?? null);
      return true;
    }
    pickedWord.value = null;
    picked.value = finding;
    pickedName.value = group?.name ?? "";
    pickedIgnored.value = deps.isIgnored(raw);
    void place();
    return true;
  }

  /**
   * Тап по слову, которое детектор ПД не считает.
   *
   * Облачка тут нет: имя человек придумывает сам, поэтому решение принимает
   * панель над полем. Открываем её на слове целиком, а не на одном символе.
   */
  function openWord(caret: number): boolean {
    const span = wordAt(deps.draft.value, caret);
    if (!span) return false;
    picked.value = null;
    pickedWord.value = span;
    pickedName.value = "";
    pickedIgnored.value = false;
    anchor.value = null;
    return true;
  }

  /** Облачко над словом; на телефоне — над полем, чтобы не лезть под клавиатуру. */
  async function place(): Promise<void> {
    const current = picked.value;
    if (!current) {
      anchor.value = null;
      return;
    }
    await nextTick();
    const area = deps.composerEl();
    const bubble = bubbleElement();
    const box = area?.closest(".chat-panel__composer-box") as HTMLElement | null;
    if (!area || !bubble || !box) {
      anchor.value = null;
      return;
    }
    const point = measureCaret(area, deps.visibleOffset(current.start));
    if (!point) {
      anchor.value = null;
      return;
    }
    const areaRect = area.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const baseLeft = areaRect.left - boxRect.left - box.clientLeft + area.clientLeft;
    const baseTop = areaRect.top - boxRect.top - box.clientTop + area.clientTop;
    const placement = placeBubble({
      wordLeft: baseLeft + point.left,
      wordTop: baseTop + point.top,
      lineHeight: point.lineHeight,
      bubbleWidth: bubble.offsetWidth,
      bubbleHeight: bubble.offsetHeight,
      boxWidth: box.clientWidth,
    });
    if (deps.compact() && placement.below) {
      anchor.value = { left: placement.left, top: 4, below: false };
      return;
    }
    anchor.value = placement;
  }

  /** «Другое»: скрываем под своим именем — все вхождения сразу. */
  function applyOther(name: string): void {
    const current = picked.value;
    const word = pickedWord.value;
    const text = name.trim();
    if (!text) return;
    if (!current && !word) return;
    close();
    if (current) {
      deps.apply(current, text);
      return;
    }
    if (word) deps.applyWord(word, text);
  }

  function ignorePicked(): void {
    const current = picked.value;
    if (!current) return;
    deps.ignore(current);
    pickedIgnored.value = true;
    close();
  }

  function restorePicked(): void {
    const current = picked.value;
    if (!current) return;
    deps.restore(current);
    pickedIgnored.value = false;
    close();
  }

  /** Слово изменилось или пропало — решение потеряло смысл, закрываем. */
  watch(
    () => {
      const span = pickedWord.value;
      if (!span) return null;
      return deps.draft.value.slice(span.start, span.end) || null;
    },
    (text) => {
      if (pickedWord.value && !text) close();
    },
  );

  /** Облачко переезжает вместе с полем; текст уехал — закрываем. */
  watch(picked, () => void place(), { flush: "post" });
  watch(
    () => {
      const current = picked.value;
      if (!current) return "";
      return deps.draft.value.slice(current.start, current.end);
    },
    (text) => {
      if (picked.value && !text) close();
    },
  );

  return {
    picked,
    pickedWord,
    pickedName,
    pickedIgnored,
    anchor,
    openAt,
    openSpan,
    place,
    close,
    applyOther,
    ignorePicked,
    restorePicked,
  };
}
