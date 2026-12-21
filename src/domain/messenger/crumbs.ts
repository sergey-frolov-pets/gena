/**
 * Крошки пути: дом, место, комната.
 *
 * Подписи места и комнаты передаёт вызывающий. Дом без подписи: текст
 * берётся из локали, когда появится оболочка. Комната без места в путь
 * не входит.
 */

export const HOME_CRUMB_ID = "home";

export type CrumbLevel = "home" | "place" | "room";

export interface PathCrumb {
  level: CrumbLevel;
  id: string;
  title: string;
}

export function pathCrumbs(
  place?: { id: string; title: string },
  room?: { id: string; title: string },
): PathCrumb[] {
  const crumbs: PathCrumb[] = [{ level: "home", id: HOME_CRUMB_ID, title: "" }];
  if (!place) return crumbs;
  crumbs.push({ level: "place", id: place.id, title: place.title });
  if (room) crumbs.push({ level: "room", id: room.id, title: room.title });
  return crumbs;
}

/** Куда поднимает стрелка назад. С дома подниматься некуда. */
export function crumbBack(crumbs: readonly PathCrumb[]): PathCrumb | null {
  if (crumbs.length < 2) return null;
  return crumbs[crumbs.length - 2] ?? null;
}
