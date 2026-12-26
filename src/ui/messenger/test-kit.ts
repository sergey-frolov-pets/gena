/** Заготовки для тестов модулей мессенджера: записи базы и поддельный сервер. */
import { vi } from "vitest";
import type { Membership } from "@/domain/messenger/member";
import type { Room } from "@/domain/messenger/room";
import type { ServerPeopleRoom, ServerPerson } from "@/lib/server/gena-server";
import { agents, clearMessages, sessions } from "@/lib/app/store";
import { closeDb } from "@/storage/db";
import type { Agent, GenaServer, Message, Session } from "@/storage/types";

export function makeSession(id: string, patch: Partial<Session> = {}): Session {
  return { id, agentId: "agent-1", title: id, createdAt: 1, updatedAt: 1, messageCount: 0, ...patch };
}

export function makeMessage(id: string, sessionId: string, patch: Partial<Message> = {}): Message {
  return { id, sessionId, role: "user", content: id, createdAt: 1, ...patch };
}

export function makeRoom(id: string, patch: Partial<Room> = {}): Room {
  return { id, placeId: "local", kind: "channel", title: id, createdAt: 1, updatedAt: 1, ...patch };
}

export function makeAgent(id: string): Agent {
  return {
    id,
    name: `Имя ${id}`,
    address: "http://127.0.0.1:9",
    sealedKey: "",
    settings: { contextSize: 8, callLimit: 0, llmModel: "" },
    createdAt: 1,
    updatedAt: 1,
  };
}

export function makeMember(scopeId: string, memberId: string, patch: Partial<Membership> = {}): Membership {
  return {
    id: `${scopeId}:${memberId}`,
    scope: "channel",
    scopeId,
    memberId,
    memberKind: "person",
    status: "member",
    canAddOwnModel: false,
    ...patch,
  };
}

export function makeServer(id: string, role: "owner" | "guest" = "owner"): GenaServer {
  return {
    id,
    name: `Сервер ${id}`,
    url: "http://127.0.0.1:9",
    sealedToken: "",
    lastCheck: { at: 1, role },
    createdAt: 1,
    updatedAt: 1,
  };
}

export function makeServerRoom(id: string, patch: Partial<ServerPeopleRoom> = {}): ServerPeopleRoom {
  return { id, kind: "channel", title: id, createdBy: "person:owner", createdAt: 1, updatedAt: 1, ...patch };
}

export function makePerson(id: string, patch: Partial<ServerPerson> = {}): ServerPerson {
  return { id, name: `Имя ${id}`, status: "member", createdAt: 1, ...patch };
}

/** Ответы сервера по умолчанию. В тесте метод подменяют через `mock…`. */
export function fakeClient() {
  return {
    status: vi.fn(async () => ({ role: "owner", workspace: false }) as Record<string, unknown>),
    listPeople: vi.fn(async () => [makePerson("person:owner", { status: "owner" }), makePerson("anna")]),
    listPeopleRooms: vi.fn(async () => [makeServerRoom("r1")]),
    getPeopleRoom: vi.fn(async (id: string) => ({ room: makeServerRoom(id), members: [] as unknown[] })),
    createPeopleRoom: vi.fn(async (input: Partial<ServerPeopleRoom>) => makeServerRoom("new", input)),
    patchPeopleRoom: vi.fn(async (id: string, patch: Partial<ServerPeopleRoom>) => makeServerRoom(id, patch)),
    deletePeopleRoom: vi.fn(async (_id: string) => {}),
    addPeopleRoomModel: vi.fn(async (_room: string, _id: string, _name: string) => {}),
    addPeopleRoomMember: vi.fn(async (_room: string, _person: string) => {}),
    patchPeopleRoomMember: vi.fn(async (_room: string, _person: string, _role: string) => {}),
    addPerson: vi.fn(async (input: { name: string }) => makePerson("added", input)),
    search: vi.fn(async (_needle: string) => ({ hits: [] as unknown[] })),
  };
}

export type FakeClient = ReturnType<typeof fakeClient>;

/** Пустые база и состояние приложения перед следующим тестом. */
export async function resetMessenger(): Promise<void> {
  clearMessages();
  sessions.value = [];
  agents.value = [];
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase("gena");
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
