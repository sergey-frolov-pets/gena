/**
 * Цвет проекта — по его id, а не по порядку в списке.
 *
 * Палитра фиксирована: оттенок не меняется между перезагрузками и не
 * перескакивает, когда проектов становится больше или меньше.
 */
const COLORS = ["#7c5cff", "#2f9e6e", "#c2410c", "#0f766e", "#b45309", "#be185d"];

export function projectColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[hash % COLORS.length];
}
