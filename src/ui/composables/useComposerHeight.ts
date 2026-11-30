/**
 * Ручная высота поля ввода: ручка сверху, двойной клик — авторасчёт,
 * «свернуть» — одна строка.
 *
 * Меряем/растягиваем через сам `textarea`; автогроу остаётся в `useComposer`.
 */
import { nextTick, type Ref } from "vue";

export interface ComposerHeightDeps {
  el: Ref<HTMLTextAreaElement | null>;
  manualHeight: Ref<number | null>;
  collapsed: Ref<boolean>;
  compact: Ref<boolean>;
  autoGrow: () => void | Promise<void>;
  /** Сжали поле — облачко подсказки над ним больше не нужно. */
  onCollapse?: () => void;
  min: number;
  max: number;
}

export function useComposerHeight(deps: ComposerHeightDeps) {
  function setManualHeight(px: number): void {
    deps.collapsed.value = false;
    const value = Math.min(deps.max, Math.max(deps.min, px));
    deps.manualHeight.value = Math.round(value);
    const el = deps.el.value;
    if (el) el.style.height = `${deps.manualHeight.value}px`;
    void deps.autoGrow();
  }

  /**
   * Тянем за ручку: вверх — поле выше, вниз — ниже. Тач и мышь одинаково,
   * через pointer events; без захвата указателя хватает слушателей на window.
   */
  function onGripDown(event: PointerEvent): void {
    const el = deps.el.value;
    if (!el) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = el.getBoundingClientRect().height;
    const grip = event.currentTarget as HTMLElement | null;
    try {
      grip?.setPointerCapture?.(event.pointerId);
    } catch {
      // Старый WebView без захвата указателя.
    }
    const move = (e: PointerEvent) => setManualHeight(startHeight + (startY - e.clientY));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  /** Двойной клик по ручке возвращает авторасчёт по строкам. */
  function resetHeight(): void {
    deps.manualHeight.value = null;
    deps.collapsed.value = false;
    void deps.autoGrow();
  }

  /** Экранная клавиатура: узкий экран или палец вместо мыши. */
  function usesOnScreenKeyboard(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return deps.compact.value || window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  }

  /** «Свернуть»: поле остаётся, высота становится в одну строку. */
  function collapse(): void {
    deps.manualHeight.value = null;
    deps.collapsed.value = true;
    deps.onCollapse?.();
    void deps.autoGrow();
    // «Свернуть» уменьшает поле, а не приглашает печатать: на телефоне фокус
    // в поле поднял бы клавиатуру поверх только что сжатого поля.
    if (!usesOnScreenKeyboard()) void nextTick(() => deps.el.value?.focus());
  }

  return { setManualHeight, onGripDown, resetHeight, usesOnScreenKeyboard, collapse };
}
