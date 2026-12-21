/**
 * Путь оболочки: последние, место, комната.
 * Стрелка назад поднимает на один уровень. С последних подниматься некуда.
 */

import type { RoomKind } from "./room";

export type ShellLevel = "home" | "place" | "room";

export interface ShellPath {
  level: ShellLevel;
  placeId: string | null;
  sessionId: string | null;
  roomTitle: string;
  /** Вид открытой комнаты. Нет комнаты — поля пустые. */
  roomKind: RoomKind | null;
  projectId: string | null;
  roomId: string | null;
}

export interface ShellRoom {
  kind: RoomKind;
  projectId?: string | null;
  roomId?: string | null;
}

export const HOME_PATH: ShellPath = {
  level: "home",
  placeId: null,
  sessionId: null,
  roomTitle: "",
  roomKind: null,
  projectId: null,
  roomId: null,
};

export function openPlace(placeId: string): ShellPath {
  return {
    level: "place",
    placeId,
    sessionId: null,
    roomTitle: "",
    roomKind: null,
    projectId: null,
    roomId: null,
  };
}

export function openRoom(
  placeId: string,
  sessionId: string | null,
  roomTitle: string,
  room: ShellRoom = { kind: "chat" },
): ShellPath {
  const projectId = room.projectId?.trim() || null;
  return {
    level: "room",
    placeId,
    sessionId,
    roomTitle,
    roomKind: room.kind,
    projectId,
    roomId: room.roomId?.trim() || null,
  };
}

export function shellBack(path: ShellPath): ShellPath {
  if (path.level === "room" && path.placeId) return openPlace(path.placeId);
  if (path.level === "place" || path.level === "room") return { ...HOME_PATH };
  return path;
}
