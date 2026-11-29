/**
 * Горизонтальный сдвиг поповера, чтобы он не вылезал за край экрана.
 *
 * Меню, прижатые к кнопке (`right: 0` или `left: 0`), на узком экране уезжают
 * за вьюпорт: кнопка стоит не у края, а меню шире свободного места. Функция
 * возвращает, на сколько пикселей сдвинуть меню вправо (может быть
 * отрицательным), чтобы оно целиком попало в экран с отступом `pad`.
 *
 * Если меню шире экрана — сначала прижимаем правый край, потом левый, то есть
 * в приоритете видимость левой части (там чекбокс и начало текста).
 */
export type PopoverRect = {
  left: number;
  right: number;
};

export function clampShiftX(rect: PopoverRect, viewportWidth: number, pad = 8): number {
  const limit = viewportWidth - pad;
  let dx = 0;
  if (rect.right > limit) dx = limit - rect.right;
  if (rect.left + dx < pad) dx = pad - rect.left;
  if (!Number.isFinite(dx)) return 0;
  return Math.round(dx);
}
