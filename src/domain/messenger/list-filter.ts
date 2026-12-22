/**
 * Фильтр списка чатов и каналов: место, проект, модель, человек и состав.
 *
 * Место и проект выбираются вместе. «Все» не режет проекты,
 * «без проекта» оставляет только строки без проекта.
 */

import { LOCAL_PLACE_ID } from "./place";
import type { RecentRow } from "./recent";

export const PROJECT_FILTER_ALL = "all";
export const PROJECT_FILTER_NONE = "none";
export const COMPOSITION_FILTER_ANY = "";
export const COMPOSITION_FILTER_ROLES = "roles";
export const COMPOSITION_FILTER_PARTICIPANTS = "participants";

export interface ListFilterState {
  placeId: string | null;
  project: string;
  modelId: string | null;
  personId: string | null;
  /** Пусто, «roles», «participants» или `memberId|roleId`. */
  composition: string;
}

export interface ListRowFacts {
  modelIds: readonly string[];
  personIds: readonly string[];
  roleIds: readonly string[];
  /** Пары участник и роль: `memberId|roleId`. */
  roleMembers: readonly string[];
}

export function emptyListFilter(): ListFilterState {
  return {
    placeId: null,
    project: PROJECT_FILTER_ALL,
    modelId: null,
    personId: null,
    composition: COMPOSITION_FILTER_ANY,
  };
}

export function listFilterActive(filter: ListFilterState): boolean {
  return Boolean(
    filter.placeId ||
      filter.project !== PROJECT_FILTER_ALL ||
      filter.modelId ||
      filter.personId ||
      filter.composition,
  );
}

export function rowPlaceId(row: RecentRow): string | null {
  if (row.place.kind === "local") return LOCAL_PLACE_ID;
  return row.place.placeId;
}

export function matchesListFilter(
  row: RecentRow,
  placeId: string | null,
  projectFilter: string,
  extra?: Pick<ListFilterState, "modelId" | "personId" | "composition">,
  facts?: ListRowFacts,
): boolean {
  if (placeId && rowPlaceId(row) !== placeId) return false;
  const projectId = row.room.projectId;
  if (projectFilter !== PROJECT_FILTER_ALL) {
    if (projectFilter === PROJECT_FILTER_NONE) {
      if (projectId) return false;
    } else if (projectId !== projectFilter) {
      return false;
    }
  }
  if (!extra) return true;
  if (extra.modelId && !(facts?.modelIds ?? []).includes(extra.modelId)) return false;
  if (extra.personId && !(facts?.personIds ?? []).includes(extra.personId)) return false;
  if (extra.composition === COMPOSITION_FILTER_ROLES && (facts?.roleIds.length ?? 0) === 0) return false;
  if (extra.composition === COMPOSITION_FILTER_PARTICIPANTS) {
    const people = facts?.personIds.length ?? 0;
    const models = facts?.modelIds.length ?? 0;
    if (people + models === 0) return false;
  }
  if (extra.composition.includes("|") && !(facts?.roleMembers ?? []).includes(extra.composition)) return false;
  return true;
}

export function matchesProjectId(projectId: string | null | undefined, projectFilter: string): boolean {
  if (projectFilter === PROJECT_FILTER_ALL) return true;
  if (projectFilter === PROJECT_FILTER_NONE) return !projectId;
  return projectId === projectFilter;
}
