/**
 * Данные экрана «Последние»: избранное, недавние чаты и каналы, места.
 *
 * Экран этим модулем не рисуется. Закреплённые строки идут первыми,
 * дальше свежие. Канал берётся из сохранённой комнаты, чат — из сессии.
 */

import type { SessionPlace } from "./place";
import { LOCAL_PLACE_ID, placeOfSession, type Place } from "./place";
import type { Room, RoomRef } from "./room";
import { roomOfSession } from "./room";

export interface RecentSession {
  id: string;
  title: string;
  pinned?: boolean;
  updatedAt: number;
  projectId?: string;
  serverId?: string;
  serverRef?: string;
}

export interface RecentRow {
  kind: "session" | "channel";
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: number;
  place: SessionPlace;
  room: RoomRef;
}

export interface RecentFeed {
  favorites: RecentRow[];
  recent: RecentRow[];
  places: Place[];
}

function byFresh(a: RecentRow, b: RecentRow): number {
  return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
}

function sessionRow(session: RecentSession): RecentRow {
  return {
    kind: "session",
    id: session.id,
    title: session.title,
    pinned: session.pinned === true,
    updatedAt: session.updatedAt,
    place: placeOfSession(session),
    room: roomOfSession(session),
  };
}

function channelProjectId(room: Room, sessions: readonly RecentSession[]): string | null {
  if (room.projectId) return room.projectId;
  const session = room.sessionId ? sessions.find((item) => item.id === room.sessionId) : undefined;
  return session?.projectId ?? null;
}

function channelRow(room: Room, sessions: readonly RecentSession[]): RecentRow {
  return {
    kind: "channel",
    id: room.id,
    title: room.title,
    pinned: room.pinned === true,
    updatedAt: room.updatedAt,
    place:
      room.placeId === LOCAL_PLACE_ID
        ? { kind: "local", placeId: LOCAL_PLACE_ID }
        : { kind: "server", placeId: room.placeId, remoteSessionId: null },
    room: {
      id: room.id,
      kind: room.kind,
      projectId: channelProjectId(room, sessions),
      sessionId: room.sessionId ?? null,
    },
  };
}

/** Места: сначала это устройство, затем серверы в переданном порядке. */
export function placesOf(servers: readonly { id: string; name: string }[], localTitle: string): Place[] {
  return [
    { id: LOCAL_PLACE_ID, kind: "local", title: localTitle },
    ...servers.map((server) => ({ id: server.id, kind: "server" as const, title: server.name })),
  ];
}

/** Избранное и недавнее. Сессия канала показывается строкой канала, не чатом. */
export function recentFeed(
  sessions: readonly RecentSession[],
  rooms: readonly Room[],
  servers: readonly { id: string; name: string }[],
  localTitle: string,
): RecentFeed {
  const sessionIds = new Set(sessions.map((session) => session.id));
  const channelSessionIds = new Set(
    rooms
      .filter((room) => room.kind === "channel" && room.sessionId)
      .map((room) => room.sessionId as string),
  );
  const rows: RecentRow[] = sessions
    .filter((session) => !channelSessionIds.has(session.id))
    .map(sessionRow);
  for (const room of rooms) {
    if (room.kind !== "channel") continue;
    if (sessionIds.has(room.id)) continue;
    rows.push(channelRow(room, sessions));
  }
  const favorites = rows.filter((row) => row.pinned).sort(byFresh);
  const recent = rows.filter((row) => !row.pinned).sort(byFresh);
  return { favorites, recent, places: placesOf(servers, localTitle) };
}
