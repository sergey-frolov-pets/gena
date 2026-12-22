/**
 * Фильтр списка чатов и каналов по месту и проекту.
 *
 * Место и проект выбираются вместе. «Все» не режет проекты,
 * «без проекта» оставляет только строки без проекта.
 */

import { LOCAL_PLACE_ID } from "./place";
import type { RecentRow } from "./recent";

export const PROJECT_FILTER_ALL = "all";
export const PROJECT_FILTER_NONE = "none";

export function rowPlaceId(row: RecentRow): string | null {
  if (row.place.kind === "local") return LOCAL_PLACE_ID;
  return row.place.placeId;
}

export function matchesListFilter(
  row: RecentRow,
  placeId: string | null,
  projectFilter: string,
): boolean {
  if (placeId && rowPlaceId(row) !== placeId) return false;
  const projectId = row.room.projectId;
  if (projectFilter === PROJECT_FILTER_ALL) return true;
  if (projectFilter === PROJECT_FILTER_NONE) return !projectId;
  return projectId === projectFilter;
}

export function matchesProjectId(projectId: string | null | undefined, projectFilter: string): boolean {
  if (projectFilter === PROJECT_FILTER_ALL) return true;
  if (projectFilter === PROJECT_FILTER_NONE) return !projectId;
  return projectId === projectFilter;
}
