/**
 * Высота панели стандартных сообщений: список должен остаться внутри чата
 * и прокручиваться, а не обрезаться сверху.
 */

/** Потолок высоты списка, px — тот же, что в CSS до замера места. */
export const QUICK_PANEL_MAX_PX = 340;
/** Доля высоты окна для того же потолка. */
export const QUICK_PANEL_VIEWPORT_RATIO = 0.5;
/** Зазор между списком и доком, px: в CSS `bottom: calc(100% + 6px)`. */
export const QUICK_PANEL_DOCK_GAP_PX = 6;
/** Отступ списка от верхнего края панели чата, px. */
export const QUICK_PANEL_EDGE_PX = 8;

export interface QuickPanelMaxHeightInput {
  /** Свободное место от верха чата до верха дока, px. */
  availablePx: number;
  /** Высота видимой области окна, px. */
  viewportPx: number;
}

/**
 * Потолок высоты списка: не выше CSS-запаса и не выше свободного места.
 * Если места почти нет, возвращаем то, что есть — список всё равно крутится.
 */
export function quickPanelMaxHeight(input: QuickPanelMaxHeightInput): number {
  const viewportCap = Math.floor(Math.max(0, input.viewportPx) * QUICK_PANEL_VIEWPORT_RATIO);
  const cap = Math.min(QUICK_PANEL_MAX_PX, viewportCap);
  const available = Math.floor(input.availablePx) - QUICK_PANEL_DOCK_GAP_PX - QUICK_PANEL_EDGE_PX;
  return Math.max(0, Math.min(cap, available));
}
