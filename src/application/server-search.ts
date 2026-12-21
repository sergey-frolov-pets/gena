/**
 * Серверный поиск: совпадение открывает локальную копию диалога
 * или комнату людей. Значения масок не подставляются — сервер отдаёт
 * тот текст, который уже сохранён.
 */

import { placeOfSession } from "@/domain/messenger/place";
import { roomOfSession } from "@/domain/messenger/room";
import type { SearchHit, SearchSession } from "@/domain/messenger/search";
import { SEARCH_HIT_LIMIT } from "@/domain/messenger/search";
import type { ServerSearchHit } from "@/lib/server/gena-server";

export interface SearchableSession extends SearchSession {
  tags?: string[];
}

const PEOPLE_ROOM_TAG_PREFIX = "people-room:";

export function peopleRoomTag(roomId: string): string {
  return `${PEOPLE_ROOM_TAG_PREFIX}${roomId}`;
}

function localSessionForRemote(
  sessions: readonly SearchableSession[],
  placeId: string,
  remoteSessionId: string,
): SearchableSession | undefined {
  return sessions.find((session) => session.serverRef === placeId && session.serverId === remoteSessionId);
}

function localSessionForRoom(
  sessions: readonly SearchableSession[],
  placeId: string,
  roomId: string,
): SearchableSession | undefined {
  const tag = peopleRoomTag(roomId);
  return sessions.find((session) => session.serverRef === placeId && session.tags?.includes(tag));
}

/** Перевести серверное совпадение в хит оболочки. */
export function hitFromServer(
  placeId: string,
  hit: ServerSearchHit,
  sessions: readonly SearchableSession[],
): SearchHit {
  if (hit.kind === "room" && hit.roomId) {
    const local = localSessionForRoom(sessions, placeId, hit.roomId);
    const sessionId = local?.id ?? `${placeId}:${hit.roomId}`;
    return {
      sessionId,
      messageId: null,
      place: { kind: "server", placeId, remoteSessionId: local?.serverId ?? null },
      room: { id: hit.roomId, kind: "chat", projectId: hit.projectId ?? null, sessionId: local?.id ?? null },
      snippet: hit.snippet,
      updatedAt: hit.updatedAt,
      placeId,
      remoteMessageId: hit.messageId,
      peopleRoomId: hit.roomId,
    };
  }
  const remoteSessionId = hit.sessionId ?? "";
  const local = remoteSessionId ? localSessionForRemote(sessions, placeId, remoteSessionId) : undefined;
  const session = local ?? {
    id: `${placeId}:${remoteSessionId}`,
    title: hit.title,
    projectId: hit.projectId,
    serverId: remoteSessionId,
    serverRef: placeId,
    updatedAt: hit.updatedAt,
  };
  return {
    sessionId: session.id,
    messageId: null,
    place: placeOfSession(session),
    room: roomOfSession(session),
    snippet: hit.snippet,
    updatedAt: hit.updatedAt,
    placeId,
    remoteSessionId,
    remoteMessageId: hit.messageId,
  };
}

function hitKey(hit: SearchHit): string {
  return [
    hit.placeId ?? (hit.place.kind === "server" ? hit.place.placeId : "local") ?? "",
    hit.peopleRoomId ?? "",
    hit.remoteSessionId ?? hit.sessionId,
    hit.remoteMessageId ?? hit.messageId ?? "title",
  ].join(":");
}

/** Локальные хиты важнее: серверный дубль той же копии не повторяем. */
export function mergeSearchHits(local: readonly SearchHit[], remote: readonly SearchHit[]): SearchHit[] {
  const seen = new Set(local.map(hitKey));
  const merged = [...local];
  for (const hit of remote) {
    const key = hitKey(hit);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(hit);
  }
  merged.sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId));
  return merged.slice(0, SEARCH_HIT_LIMIT);
}
