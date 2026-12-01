/**
 * Подписи проекта в узких местах интерфейса: на вкладке диалога и в строке
 * истории. Имя проекта хранится как есть; здесь — только сжатые формы имени,
 * чтобы оно читалось на телефоне, а не пряталось в цветную точку.
 */

/** Сколько знаков имени помещается в подпись вкладки без переноса. */
export const PROJECT_NAME_MAX = 12;

/**
 * Имя проекта одной строкой: лишние пробелы схлопнуты, длинное имя обрезано
 * по границе слова и закрыто многоточием. «Покупки и доставка» → «Покупки».
 */
export function shortProjectName(name: string, max = PROJECT_NAME_MAX): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= max) return clean;
  const first = clean.split(" ")[0] ?? "";
  if (first && first.length <= max) return first;
  const cut = Math.max(1, max - 1);
  return `${clean.slice(0, cut).trimEnd()}…`;
}

/**
 * Инициалы для мобильной пилюли: «Дизайн системы» → «Дс», «Дом» → «До».
 * Одна буква тоже допустима — вызывающий сам выбирает длину.
 */
export function projectInitials(name: string, max = 2): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const words = clean.split(" ").filter(Boolean);
  if (words.length === 0) return "";
  const letters = words.length > 1 ? words.map((word) => word.charAt(0)) : [...words[0]];
  const picked = letters.slice(0, Math.max(1, max)).join("");
  return picked.charAt(0).toUpperCase() + picked.slice(1).toLowerCase();
}
