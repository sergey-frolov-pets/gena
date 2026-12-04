import { computed, nextTick, ref, type Ref } from "vue";
import { measureCaret, placeBubble } from "@/domain/token/caret-point";
import {
  describeFieldPick,
  replaceFieldPick,
  type FieldPick,
  type PickEntry,
} from "@/lib/tokens/field-pick";

export interface FieldPickDeps {
  /** Черновик: в режиме значений в нём лежат токены. */
  draft: Ref<string>;
  tokenSession: () => boolean;
  composerEl: () => HTMLTextAreaElement | null;
  hasTokens: () => boolean;
  ensureTokens: () => Promise<void>;
  /** Записи справочника с падежами — то, что считается «знакомым». */
  entries: () => PickEntry[];
  /** Формы, от которых человек уже отказался крестиком. */
  refused: Ref<string[]>;
  offerKey: (text: string) => string;
  /** Смещение в черновике → в видимом тексте поля и обратно. */
  visibleOffset: (offset: number) => number;
  draftOffset: (visible: number) => number;
  forms: {
    lookup: (name: string, start: number) => string | null;
    remember: (name: string, start: number, text: string) => void;
  };
  compact: () => boolean;
  spellings: (name: string) => string[];
  /** Поле перерисовано после правки: пересобрать, поставить каретку. */
  onApplied: (caret: number) => void;
  /** Перерисовать поле, не трогая каретку (сменилась форма значения). */
  onRedraw: () => void;
  /** «Другой»: значения мало, человек хочет своё имя токена. */
  onOther: (pick: FieldPick) => void;
}

/**
 * Облачко над словом в поле ввода: тап по значению или токену.
 *
 * Координаты считаются по слову, а не по полю: textarea не отдаёт карту
 * символов, поэтому место ищется замером зеркала, а размеры облачка — по
 * фактической отрисовке.
 */
export function useFieldPick(deps: FieldPickDeps) {
  const pick = ref<FieldPick | null>(null);
  /** Номер попытки: пока справочник дочитывался, каретка уже ушла. */
  let seq = 0;
  const anchor = ref<{ left: number; top: number; below: boolean } | null>(null);
  const el = ref<HTMLElement | null>(null);

  /** Значение токена в его исходной форме — то, что было в тексте до замены. */
  const original = computed(() => {
    const current = pick.value;
    if (!current) return "";
    if (!current.tokenized) return current.value;
    return deps.forms.lookup(current.name, current.start) ?? current.value;
  });

  const spellings = computed(() => deps.spellings(pick.value?.name ?? ""));

  function drop(): void {
    pick.value = null;
    anchor.value = null;
  }

  /** Ищем фрагмент по каретке в точке тапа. */
  async function open(): Promise<void> {
    const attempt = ++seq;
    if (!deps.tokenSession()) {
      drop();
      return;
    }
    if (!deps.composerEl()) {
      pick.value = null;
      return;
    }
    if (!deps.hasTokens()) {
      await deps.ensureTokens();
      if (attempt !== seq) return;
    }
    await nextTick();
    if (attempt !== seq) return;
    const area = deps.composerEl();
    if (!area) return;
    const start = area.selectionStart ?? 0;
    const end = area.selectionEnd ?? 0;
    // Выделение обрабатывает плашка, облачко тут не нужно.
    if (end > start) {
      pick.value = null;
      return;
    }
    const caret = deps.draftOffset(start);
    let found = describeFieldPick(deps.draft.value, caret, deps.entries());
    if (!found && caret > 0) {
      found = describeFieldPick(deps.draft.value, caret - 1, deps.entries());
    }
    if (found && !found.tokenized && deps.refused.value.includes(deps.offerKey(found.text))) {
      pick.value = null;
      return;
    }
    pick.value = found;
  }

  /** Поставить облачко над словом. */
  async function place(): Promise<void> {
    const current = pick.value;
    if (!current) {
      anchor.value = null;
      return;
    }
    await nextTick();
    const area = deps.composerEl();
    const bubble = el.value;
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
    // На телефоне место под словом занимает клавиатура: список держим над полем.
    if (deps.compact() && placement.below) {
      anchor.value = { left: placement.left, top: 4, below: false };
      return;
    }
    anchor.value = placement;
  }

  function apply(target: "token" | "value"): void {
    const current = pick.value;
    if (!current) return;
    const form =
      target === "value" ? deps.forms.lookup(current.name, current.start) : null;
    if (target === "token" && !current.tokenized) {
      deps.forms.remember(current.name, current.start, current.text);
    }
    const result = replaceFieldPick(deps.draft.value, current, target, form);
    drop();
    if (!result.changed) return;
    deps.draft.value = result.text;
    void nextTick(() => deps.onApplied(result.caret));
  }

  /** Поставить другое написание той же записи. В поле остаётся оно, не канон. */
  function applySpelling(spelling: string): void {
    const current = pick.value;
    const text = spelling.trim();
    if (!current || !text) return;
    if (current.tokenized) {
      deps.forms.remember(current.name, current.start, text);
      drop();
      deps.onRedraw();
      return;
    }
    deps.draft.value =
      deps.draft.value.slice(0, current.start) + text + deps.draft.value.slice(current.end);
    drop();
    deps.onRedraw();
  }

  /**
   * Спрятать облачко, не меняя текст.
   *
   * Esc и клик мимо зовут это: иначе после выбора ⟦имени⟧ отложенный select
   * снова открывал облачко на токене, а клик мимо через крестик откатывал
   * токенизацию — жёлтая подсветка возвращалась.
   */
  function dismiss(): void {
    drop();
  }

  /**
   * Крестик: у токена — отмена токенизации (всегда значение, не скобки),
   * у значения — игнор формы (жёлтая подсветка больше не предлагается).
   */
  function close(): void {
    const current = pick.value;
    if (current?.tokenized) {
      // Даже без запомненной формы: в draft уходит pick.value (канон записи).
      apply("value");
      return;
    }
    if (current && !current.tokenized) {
      const key = deps.offerKey(current.text);
      if (key && !deps.refused.value.includes(key)) {
        deps.refused.value = [...deps.refused.value, key];
      }
    }
    drop();
  }

  /**
   * «Другой»: предложенное имя не подходит — отдаём фрагмент человеку,
   * он выделит его в поле и придумает своё имя в плашке.
   */
  function otherFieldPick(): void {
    const current = pick.value;
    if (!current || current.tokenized) return;
    drop();
    deps.onOther(current);
  }

  return {
    fieldPick: pick,
    fieldPickAnchor: anchor,
    fieldPickEl: el,
    fieldPickOriginal: original,
    fieldSpellings: spellings,
    pickComposerFragment: open,
    placeFieldPick: place,
    applyFieldPick: apply,
    applyFieldSpelling: applySpelling,
    /** Только закрыть UI — для Esc / клика мимо. */
    dismissFieldPick: dismiss,
    /** Крестик: снять токен или игнорировать жёлтую форму. */
    closeFieldPick: close,
    otherFieldPick,
  };
}
