/**
 * Автоподсветка ПД в поле ввода: подписи над кандидатами и облачко решения.
 *
 * Тумблер «робот» включает режим: детектор ищет приватное, найденные слова
 * подсвечиваются синим, над каждым стоит маленькая подпись с предложенным
 * именем токена. Тап по подписи — скрыть сразу все вхождения значения.
 * Тап по самому слову — облачко с тем же именем, «Другое» и «Игнорировать».
 *
 * Координаты считаются замером зеркала (`measureCaret`), как у облачка тапа
 * по значению: textarea не отдаёт карту символов.
 */

import { nextTick, ref, watch, type Ref } from "vue";
import { measureCaret, placeBubble } from "@/domain/token/caret-point";
import { candidateAt, buildCandidates, type Candidate } from "@/domain/privacy/candidates";
import { valueKey } from "@/domain/privacy/autotoken";
import type { Finding } from "@/domain/privacy/detect";

export interface CandidateLabel {
  /** Где стоит подпись внутри поля (пиксели от левого верхнего угла). */
  left: number;
  top: number;
  /** Предложенное имя токена: «сумма1». */
  text: string;
  /** Подпись ушла под слово — сверху места не было. */
  below: boolean;
  /** Кандидат, к которому относится подпись. */
  candidate: Candidate;
}

export interface CandidateCloudDeps {
  /** Черновик: в нём живут находки и позиции подсветки. */
  draft: Ref<string>;
  composerEl: () => HTMLTextAreaElement | null;
  /** Режим включён и диалог защищён. */
  enabled: () => boolean;
  /** Все находки текущего скана — по ним ищем слово под пальцем. */
  findings: () => readonly Finding[];
  /** Кандидаты для подписей (уже с именами и игнором). */
  candidates: () => readonly Candidate[];
  /** Записи справочника и все имена: из них берутся имена кандидатов. */
  entries: () => Parameters<typeof buildCandidates>[2];
  taken: () => readonly string[];
  /** Хеш формы игнорируется человеком именно в этом виде. */
  isIgnored: (raw: string) => boolean;
  /** Смещение черновика → видимого текста поля (режим значений). */
  visibleOffset: (offset: number) => number;
  /** Поле прокручено: подписи едут вместе с текстом. */
  scroll: () => { left: number; top: number };
  /** Корень облачка: элемент или инстанс компонента. */
  el: () => unknown;
  compact: () => boolean;
  /** Скрыть значение: `name` — имя из облачка, `null` — предложенное. */
  apply: (finding: Finding, name: string | null) => void;
  /** «Игнорировать»: остаётся подсвеченным, но больше не предлагается. */
  ignore: (finding: Finding) => void;
  /** Вернуть в подсказки: та же форма снова решает человек. */
  restore: (finding: Finding) => void;
}

export function useCandidateCloud(deps: CandidateCloudDeps) {
  /** Находка, для которой открыто облачко. */
  const picked = ref<Finding | null>(null);
  const pickedName = ref("");
  const pickedIgnored = ref(false);
  const anchor = ref<{ left: number; top: number; below: boolean } | null>(null);
  const labels = ref<CandidateLabel[]>([]);
  /** Замер идёт после отрисовки: раньше DOM ещё старый. */
  let seq = 0;

  /** Корень облачка: у компонента это инстанс, у обычного div — сам элемент. */
  function bubbleElement(): HTMLElement | null {
    const raw = deps.el();
    if (!raw) return null;
    if (raw instanceof HTMLElement) return raw;
    const holder = raw as { el?: unknown; $el?: unknown };
    const node = holder.el ?? holder.$el;
    return node instanceof HTMLElement ? node : null;
  }

  const signature = () =>
    `${deps.draft.value}\u0000${deps.candidates()
      .map((item) => `${item.name}:${item.start}:${item.end}:${Number(item.ignored)}`)
      .join(",")}`;

  /** Подписи над кандидатами: имя токена над словом, которое он закроет. */
  async function measureLabels(): Promise<void> {
    const attempt = ++seq;
    if (!deps.enabled()) {
      labels.value = [];
      return;
    }
    await nextTick();
    if (attempt !== seq) return;
    const area = deps.composerEl();
    if (!area) {
      labels.value = [];
      return;
    }
    const { left: scrollLeft } = deps.scroll();
    const next: CandidateLabel[] = [];
    for (const candidate of deps.candidates()) {
      const point = measureCaret(area, deps.visibleOffset(candidate.start));
      if (!point) continue;
      // Подпись мельче строки: сверху её ставим, если есть куда.
      // `point.top` уже учитывает прокрутку поля, а `left` — нет.
      const above = point.top - 15;
      const below = above < 0;
      next.push({
        left: Math.max(0, point.left - scrollLeft),
        top: below ? point.top + point.lineHeight : above,
        text: candidate.name,
        below,
        candidate,
      });
    }
    if (attempt !== seq) return;
    labels.value = next;
  }

  function close(): void {
    picked.value = null;
    anchor.value = null;
  }

  /** Слово под кареткой: тап по подсвеченному кандидату. */
  function openAt(caret: number): boolean {
    if (!deps.enabled()) return false;
    const finding = candidateAt(deps.findings(), caret) ?? candidateAt(deps.findings(), caret - 1);
    if (!finding) return false;
    const raw = deps.draft.value.slice(finding.start, finding.end);
    const group = deps.candidates().find(
      (item) => item.key === valueKey(deps.draft.value.slice(finding.start, finding.end)),
    );
    picked.value = finding;
    pickedName.value = group?.name ?? "";
    pickedIgnored.value = deps.isIgnored(raw);
    void place();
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

  /** Подпись нажали: скрываем все вхождения значения под предложенным именем. */
  function applyCandidate(candidate: Candidate): void {
    if (!deps.enabled()) return;
    const finding = deps.findings().find(
      (item) => item.start === candidate.start && item.end === candidate.end,
    );
    if (!finding) return;
    close();
    deps.apply(finding, candidate.name || null);
  }

  /** «Другое»: скрываем под своим именем — все вхождения сразу. */
  function applyOther(name: string): void {
    const current = picked.value;
    const text = name.trim();
    if (!current || !text) return;
    close();
    deps.apply(current, text);
  }

  function ignorePicked(): void {
    const current = picked.value;
    if (!current) return;
    deps.ignore(current);
    pickedIgnored.value = true;
    close();
    void measureLabels();
  }

  function restorePicked(): void {
    const current = picked.value;
    if (!current) return;
    deps.restore(current);
    pickedIgnored.value = false;
    close();
    void measureLabels();
  }

  /** Подписи пересобираются после каждой правки текста, прокрутки и смены режима. */
  watch(
    () =>
      signature() +
      `\u0000${deps.enabled() ? 1 : 0}\u0000${deps.scroll().top}\u0000${deps.scroll().left}`,
    () => void measureLabels(),
    { flush: "post" },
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
    pickedName,
    pickedIgnored,
    anchor,
    labels,
    measureLabels,
    openAt,
    place,
    close,
    applyCandidate,
    applyOther,
    ignorePicked,
    restorePicked,
  };
}
