/**
 * Создание комнат и запросы к комнатам сервера.
 *
 * Здесь только база и сеть. Какую комнату открыть и что показать при
 * отказе, решает оболочка мессенджера.
 */

import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import type { Room } from "@/domain/messenger/room";
import type { SearchHit } from "@/domain/messenger/search";
import type { GenaServer } from "@/domain/session";
import { createSession, loadSessions } from "@/lib/app/store";
import { clientFor, type ServerPeopleRoom } from "@/lib/server/gena-server";
import { newId } from "@/shared/id";
import { putMembership, putRoom, putSession } from "@/storage/db";
import type { Session } from "@/storage/types";
import { hitFromServer, peopleRoomTag, type SearchableSession } from "./server-search";

export interface RoomCaps {
  /** Лимиты расхода комнаты. Ноль — без лимита. */
  capTokens: number;
  capMoney: number;
}

export interface NewServerRoom extends RoomCaps {
  kind: "channel" | "chat";
  title: string;
  projectId?: string;
  models: readonly { id: string; name: string }[];
}

export interface NewLocalChannel extends RoomCaps {
  placeId: string;
  title: string;
  projectId?: string;
  sessionId: string;
  memberIds: readonly string[];
  /** Подпись владельца канала в составе. */
  ownerName: string;
}

export async function listServerRooms(server: GenaServer): Promise<ServerPeopleRoom[]> {
  return (await clientFor(server)).listPeopleRooms();
}

export async function getServerRoom(server: GenaServer, roomId: string): Promise<ServerPeopleRoom> {
  return (await (await clientFor(server)).getPeopleRoom(roomId)).room;
}

/** Личная переписка с человеком сервера. */
export async function createDirectRoom(server: GenaServer, personId: string, name: string): Promise<ServerPeopleRoom> {
  return (await clientFor(server)).createPeopleRoom({ kind: "dm", title: name, memberIds: [personId] });
}

/** Комната на сервере: сначала сама комната, затем модели, перечень и лимиты. */
export async function createServerRoom(server: GenaServer, input: NewServerRoom): Promise<ServerPeopleRoom> {
  const client = await clientFor(server);
  const room = await client.createPeopleRoom({
    kind: input.kind,
    title: input.title,
    ...(input.projectId ? { projectId: input.projectId } : {}),
  });
  for (const model of input.models) await client.addPeopleRoomModel(room.id, model.id, model.name);
  await client.patchPeopleRoom(room.id, {
    engage: input.models.map((model) => ({ memberId: model.id })),
    capTokens: input.capTokens,
    capMoney: input.capMoney,
  });
  return room;
}

/** Локальный канал и запись о его владельце. Диалог канала уже создан. */
export async function createLocalChannelRoom(input: NewLocalChannel): Promise<Room> {
  const now = Date.now();
  const room: Room = {
    id: newId("channel"),
    placeId: input.placeId,
    kind: "channel",
    title: input.title,
    sessionId: input.sessionId,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    engage: input.memberIds.map((memberId) => ({ memberId })),
    capTokens: input.capTokens || undefined,
    capMoney: input.capMoney || undefined,
    createdAt: now,
    updatedAt: now,
  };
  await putRoom(room);
  await putMembership({
    id: newId("mem"),
    scope: "channel",
    scopeId: room.id,
    memberId: LOCAL_PERSON_ID,
    memberKind: "person",
    status: "owner",
    canAddOwnModel: true,
    name: input.ownerName,
  });
  return room;
}

/** Локальный диалог комнаты сервера. */
export async function createPeopleRoomSession(
  room: ServerPeopleRoom,
  placeId: string,
  agentId: string,
): Promise<Session> {
  const session = await createSession(agentId, room.title);
  session.tags = [peopleRoomTag(room.id)];
  session.serverRef = placeId;
  await putSession(session);
  await loadSessions();
  return session;
}

/** Поиск по всем серверам. Сервер без поиска не должен прятать остальные совпадения. */
export async function searchServers(
  servers: readonly GenaServer[],
  needle: string,
  sessions: () => readonly SearchableSession[],
): Promise<SearchHit[]> {
  const found: SearchHit[] = [];
  for (const server of servers) {
    try {
      const payload = await (await clientFor(server)).search(needle);
      for (const hit of payload.hits) found.push(hitFromServer(server.id, hit, sessions()));
    } catch {
      // Сервер промолчал: остаются локальные совпадения и другие серверы.
    }
  }
  return found;
}
