/**
 * Высота оболочки TokenNamePanel.
 *
 * 4 ряда × 26px (значение, форма, две полоски чипов) + 3×3px gap + 6px padding.
 * Фиксируем, чтобы появление чипов не подпрыгивало ленту над композером.
 */
export const TOKEN_NAME_PANEL_ROW_PX = 26;
export const TOKEN_NAME_PANEL_GAP_PX = 3;
export const TOKEN_NAME_PANEL_PAD_Y_PX = 6;
export const TOKEN_NAME_PANEL_HEIGHT_PX =
  TOKEN_NAME_PANEL_ROW_PX * 4 + TOKEN_NAME_PANEL_GAP_PX * 3 + TOKEN_NAME_PANEL_PAD_Y_PX;
