/**
 * Куда можно перенести или скопировать чат и канал.
 *
 * Проект принадлежит одному месту. Серверная комната остаётся на своём сервере.
 */

import { placeIdOfProject } from "./place";

export interface RelocatePlace {
  id: string;
}

export interface RelocateProject {
  id: string;
  serverId?: string;
}

/** Места назначения. Серверная комната не уходит с своего сервера. */
export function relocatePlaces<T extends RelocatePlace>(
  places: readonly T[],
  sourcePlaceId: string,
  serverRoom: boolean,
): T[] {
  if (!serverRoom) return [...places];
  return places.filter((place) => place.id === sourcePlaceId);
}

/** Проекты выбранного места. */
export function relocateProjects<T extends RelocateProject>(
  projects: readonly T[],
  placeId: string,
): T[] {
  return projects.filter((project) => placeIdOfProject(project) === placeId);
}

/** Назначение допустимо: проект, если он есть, стоит в выбранном месте. */
export function relocateTargetAllowed(
  placeId: string,
  project: RelocateProject | null,
  sourcePlaceId: string,
  serverRoom: boolean,
): boolean {
  if (!placeId) return false;
  if (serverRoom && placeId !== sourcePlaceId) return false;
  if (!project) return true;
  return placeIdOfProject(project) === placeId;
}
