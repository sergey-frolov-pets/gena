import { computed, nextTick, ref } from "vue";
import { composerFieldHeight } from "@/domain/composer";
import {
  COMPOSER_LAYOUTS,
  COMPOSER_SIDE_GAPS,
  layoutForLines,
  resolveComposerLayout,
  type ComposerLayout,
} from "@/domain/composerLayout";

/** Границы ручного растяжения: одна строка и примерно 14 строк. */
export const COMPOSER_MANUAL_MIN = 38;
export const COMPOSER_MANUAL_MAX = 360;
/** С этой высоты у колонок появляются «Очистить» и «Свернуть». */
export const COMPOSER_TOP_BUTTON_LINES = 4;
/**
 * «Свернуть» нужно только на предельной высоте: ниже четырёх строк в поле
 * и так видно всё. Правило Сергея 26.11.2026.
 */
export const COMPOSER_COLLAPSE_LINES = 4;

/** Свойства, от которых зависит перенос строк и высота строки. */
const MIRROR_STYLE_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "lineHeight",
  "textIndent",
  "whiteSpace",
  "overflowWrap",
  "wordBreak",
  "boxSizing",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

/**
 * Скрытое зеркало поля ввода.
 *
 * Раньше высоту мерили на самом поле: на миг ставили height: 0, читали
 * scrollHeight и возвращали высоту. При наборе у конца строки это видно как
 * мерцание. Зеркало живёт вне раскладки, поэтому видимое поле не меняется
 * вовсе — высота ставится один раз, уже посчитанной.
 */
let composerMirror: HTMLTextAreaElement | null = null;

function composerMirrorEl(): HTMLTextAreaElement {
  if (composerMirror?.isConnected) return composerMirror;
  const mirror = document.createElement("textarea");
  mirror.setAttribute("aria-hidden", "true");
  mirror.tabIndex = -1;
  mirror.readOnly = true;
  const box = mirror.style;
  box.position = "fixed";
  box.top = "-10000px";
  box.left = "-10000px";
  box.zIndex = "-1";
  box.visibility = "hidden";
  box.pointerEvents = "none";
  box.minHeight = "0";
  box.height = "0";
  box.overflow = "hidden";
  box.resize = "none";
  box.background = "transparent";
  box.color = "transparent";
  document.body.appendChild(mirror);
  composerMirror = mirror;
  return mirror;
}

/** Высота текста без padding — замер по зеркалу той же ширины. */
function measureComposerContent(
  el: HTMLTextAreaElement,
  width: number,
  padding: number,
): number {
  const mirror = composerMirrorEl();
  const live = window.getComputedStyle(el) as unknown as Record<string, string>;
  const copy = mirror.style as unknown as Record<string, string>;
  for (const key of MIRROR_STYLE_KEYS) {
    const value = live[key];
    if (value !== undefined) copy[key] = value;
  }
  mirror.style.height = "0px";
  mirror.style.width = Math.max(1, width || el.offsetWidth || 1) + "px";
  mirror.value = el.value;
  return Math.max(0, mirror.scrollHeight - padding);
}

export interface UseComposerOptions {
  /** Ключ набора кнопок: по нему сбрасывается кеш ширин боковых групп. */
  buttonsKey: () => string;
}

/**
 * Геометрия поля ввода: автогроу по строкам, раскладка кнопок вокруг поля,
 * запас под полосу прокрутки и смещение подложки подсветки.
 *
 * Всё, что зависит от домена (кнопки, ходы), приходит снаружи через `buttonsKey`.
 */
export function useComposer(options: UseComposerOptions) {
  const el = ref<HTMLTextAreaElement | null>(null);
  /** Контейнер композера: его ширина не зависит от раскладки кнопок. */
  const boxEl = ref<HTMLElement | null>(null);
  /** Замеренная ширина боковых групп по раскладкам; null — ещё не мерили. */
  const sideWidths = ref<Record<ComposerLayout, number> | null>(null);
  /** Ключ набора кнопок — по нему сбрасываем кеш ширин боковых групп. */
  const sideWidthsKey = ref("");
  /** Ширина полосы прокрутки поля (стабильна при `scrollbar-gutter: stable`). */
  const gutter = ref<number | null>(null);
  /** Последний warn об обрезанном верхе — чтобы не спамить в консоль на каждый символ. */
  const lastGrowWarn = ref(0);
  /** Сколько строк занимает текст. Высота шагает ровно на одну строку за раз. */
  const lines = ref(1);
  /** Ширина поля на последнем замере: по ней видно, что переносы надо пересчитать. */
  const measureWidth = ref(0);
  /** line-height и padding последнего замера — чтобы ручная высота переводилась в строки. */
  const lineHeight = ref(20);
  const pad = ref(12);
  /** Ручная высота поля ввода в пикселях; null — авторасчёт по строкам. */
  const manualHeight = ref<number | null>(null);
  /**
   * «Свернуть» не прячет поле: текст остаётся, видно одну строку, остальное в прокрутке.
   * Снимается ручкой или когда текста снова хватает на одну строку.
   */
  const collapsed = ref(false);

  /**
   * Флаг замера: пока он поднят, события select/selectionchange видят пустое
   * выделение. Без него плашка «заменить на токен» закрывалась на каждом
   * пересчёте высоты.
   */
  const isMeasuring = { value: false };

  /** Прокрутка поля: подложка едет вместе с текстом. */
  const marksScroll = ref({ left: 0, top: 0 });
  /**
   * Ширина полосы прокрутки поля: у подложки своей полосы нет, и без этого
   * запаса текст в ней переносится позже, чем в поле.
   */
  const marksGutter = ref(0);

  /** Сколько строк видно сейчас, а не сколько их в тексте. */
  const shownLines = computed(() => {
    if (collapsed.value) return 1;
    if (manualHeight.value !== null) {
      const line = lineHeight.value > 0 ? lineHeight.value : 20;
      const content = Math.max(0, manualHeight.value - pad.value);
      return Math.max(1, Math.round(content / line));
    }
    return lines.value;
  });
  /** «Очистить» — верх левой колонки, с четырёх строк. */
  const tall = computed(() => shownLines.value >= COMPOSER_TOP_BUTTON_LINES);
  /** «Свернуть» — только с четырёх строк, то есть на предельной высоте поля. */
  const collapsible = computed(() => shownLines.value >= COMPOSER_COLLAPSE_LINES);

  /**
   * Раскладка кнопок вокруг поля (правило Сергея 27.11.2026): одна и две строки —
   * кнопки в ряд, как в однострочном поле; с трёх строк — столбцы кнопок слева
   * и справа; с четырёх сверху добавляются «Очистить» и «Свернуть».
   */
  const layout = computed<ComposerLayout>(() => layoutForLines(shownLines.value));

  /**
   * Ширина боковых групп кнопок для каждой раскладки.
   *
   * Кнопки имеют фиксированный размер в px и не зависят от ширины окна, поэтому
   * замер достаточно сделать один раз. На время замера контейнеру временно
   * присваивается класс каждой раскладки — на ширине контейнера это не отражается
   * (в отличие от поля), и цикл пересчётов не возникает.
   */
  function measureSideWidths(): Record<ComposerLayout, number> | null {
    const box = boxEl.value;
    if (!box) return null;
    const lead = box.querySelector<HTMLElement>(".chat-panel__composer-lead");
    const actions = box.querySelector<HTMLElement>(".chat-panel__composer-actions");
    if (!lead || !actions) return null;
    const classes = ["is-buttons-row", "is-buttons-column"];
    const widths = {} as Record<ComposerLayout, number>;
    for (const item of COMPOSER_LAYOUTS) {
      box.classList.remove(...classes);
      box.classList.add(`is-buttons-${item}`);
      widths[item] = lead.offsetWidth + actions.offsetWidth;
    }
    box.classList.remove(...classes);
    box.classList.add(`is-buttons-${layout.value}`);
    sideWidths.value = widths;
    return widths;
  }

  /** Запомнить, сколько места съедает полоса прокрутки поля. */
  function measureMarksGutter(): void {
    const area = el.value;
    if (!area) return;
    const value = Math.max(0, area.offsetWidth - area.clientWidth);
    if (value !== marksGutter.value) marksGutter.value = value;
  }

  /** Прокрутка поля → смещение подложки подсветки (и запас под полосу). */
  function syncMarksScroll(): void {
    const area = el.value;
    marksScroll.value = { left: area?.scrollLeft ?? 0, top: area?.scrollTop ?? 0 };
    measureMarksGutter();
  }

  async function autoGrow(): Promise<void> {
    await nextTick();
    const area = el.value;
    if (!area) return;
    // Замер на мгновение схлопывает поле. Без флага событие select видело пустое
    // выделение и тут же закрывало плашку добавления токена.
    isMeasuring.value = true;
    const selectionStart = area.selectionStart;
    const selectionEnd = area.selectionEnd;
    const style = window.getComputedStyle(area);
    const padding =
      (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    // "normal" в computed style — считаем от размера шрифта (line-height 1.4 в CSS).
    const line =
      parseFloat(style.lineHeight) || Math.round((parseFloat(style.fontSize) || 14.4) * 1.4);
    // Ширину поля для замера берём из стабильной ширины контейнера, а не из
    // текущей ширины самого поля: раскладка (и ширина поля) зависит от числа
    // строк, поэтому замер по текущей ширине зацикливался (см. resolveComposerLayout).
    const box = boxEl.value;
    const boxStyle = box ? window.getComputedStyle(box) : null;
    const boxContentWidth = box
      ? box.clientWidth -
        (parseFloat(boxStyle!.paddingLeft) || 0) -
        (parseFloat(boxStyle!.paddingRight) || 0)
      : 0;
    // Набор кнопок мог измениться (микрофон/молния появились, send↔stop 36↔30 px) —
    // сбрасываем кеш ширин боковых групп по сигнатуре.
    const buttonsKey = options.buttonsKey();
    if (buttonsKey !== sideWidthsKey.value) {
      sideWidthsKey.value = buttonsKey;
      sideWidths.value = null;
    }
    const sideWidth =
      sideWidths.value ?? measureSideWidths() ?? { row: 0, column: 0 };
    // Полоса прокрутки сужает контентную ширину поля — вычитаем её из ширины
    // замера. При scrollbar-gutter: stable резерв постоянен на любой высоте.
    if (gutter.value === null) {
      gutter.value = Math.max(0, area.offsetWidth - area.clientWidth);
    }

    let count: number;
    if (collapsed.value) {
      count = 1;
    } else if (manualHeight.value !== null) {
      // Ручная высота: строки считаем от самой высоты, как shownLines.
      const content = Math.max(0, manualHeight.value - padding);
      count = Math.max(1, Math.round(content / (line > 0 ? line : 20)));
    } else {
      count = resolveComposerLayout(
        {
          boxContentWidth,
          gaps: COMPOSER_SIDE_GAPS,
          sideWidth,
          lineHeight: line,
          gutter: gutter.value ?? 0,
        },
        (fieldWidth) => measureComposerContent(area, fieldWidth, padding),
      ).lines;
    }

    // Текст снова в одну строку — свёрнутое состояние больше не нужно.
    if (collapsed.value && count <= 1) collapsed.value = false;
    lines.value = count;
    lineHeight.value = line;
    pad.value = padding;
    measureWidth.value = boxContentWidth;
    const height =
      !collapsed.value && manualHeight.value !== null
        ? manualHeight.value
        : composerFieldHeight(shownLines.value, line, padding);
    const nextHeight = height + "px";
    if (area.style.height !== nextHeight) area.style.height = nextHeight;
    if (import.meta.env.DEV && area.scrollHeight > area.clientHeight + 1) {
      const now = performance.now();
      if (now - lastGrowWarn.value > 500) {
        lastGrowWarn.value = now;
        console.warn("[composer] height < scrollHeight", {
          clientHeight: area.clientHeight,
          scrollHeight: area.scrollHeight,
          lines: count,
          layout: layout.value,
          gutter: gutter.value,
        });
      }
    }
    if (document.activeElement === area && selectionStart !== null && selectionEnd !== null) {
      try {
        area.setSelectionRange(selectionStart, selectionEnd);
      } catch {
        // Поле уже не в фокусе — ничего страшного.
      }
    }
    isMeasuring.value = false;
    // Поле стало ниже — подложка подсветки едет за текстом. Прокрутка при этом
    // остаётся прежней, и подсветка «отставала» от текста: пересчитываем её.
    syncMarksScroll();
  }

  return {
    el,
    boxEl,
    sideWidths,
    sideWidthsKey,
    gutter,
    lastGrowWarn,
    lines,
    measureWidth,
    lineHeight,
    pad,
    manualHeight,
    collapsed,
    isMeasuring,
    marksScroll,
    marksGutter,
    shownLines,
    tall,
    collapsible,
    layout,
    measureSideWidths,
    measureMarksGutter,
    syncMarksScroll,
    autoGrow,
  };
}
