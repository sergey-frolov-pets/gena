/**
 * Цвет проекта — по его id, а не по порядку в списке.
 *
 * Палитра фиксирована: оттенок не меняется между перезагрузками и не
 * перескакивает, когда проектов становится больше или меньше.
 */
import type { Project } from "@/storage/types";

const COLORS = ["#7c5cff", "#2f9e6e", "#c2410c", "#0f766e", "#b45309", "#be185d"];

export function projectColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COLORS[hash % COLORS.length];
}

/** Цвет проекта: свой из настроек, иначе выведенный из id. */
export function colorOfProject(project: { id: string; color?: string }): string {
  return project.color?.trim() || projectColor(project.id);
}

/**
 * Карта «id проекта → цвет» для списков и вкладок: считается один раз на
 * рендер, а не на каждую строку.
 */
export function projectColors(projects: Project[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const project of projects) map.set(project.id, colorOfProject(project));
  return map;
}
