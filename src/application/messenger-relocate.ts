/**
 * Перенос и копирование чата или канала в место и проект.
 *
 * Сообщения уходят как сохранены: значения масок сюда не подставляются.
 * Ключи подключений и справочник масок не копируются.
 */

import { newId } from "@/shared/id";
import { LOCAL_PLACE_ID, placeIdOfProject, placeOfSession } from "@/domain/messenger/place";
import { relocateTargetAllowed } from "@/domain/messenger/relocate";
import type { Room } from "@/domain/messenger/room";
import type { Message, Project, Session } from "@/storage/types";
import {
  deleteMembership,
  deleteRoom,
  getProject,
  getServer,
  getSession,
  listAgents,
  listMemberships,
  listMessages,
  listProjects,
  listRooms,
  listServers,
  listSessions,
  putMembership,
  putMessage,
  putRoom,
  putSession,
} from "@/storage/db";
import { createServerSession, syncSessionToServer } from "@/lib/server/server-sessions";
import { clientFor, type ServerPeopleRoomPayload } from "@/lib/server/gena-server";
import { addSessionToProject, removeSessionFromProject, syncProjectToServer } from "@/lib/project/projects";
import { loadSessions, removeSession } from "@/lib/app/store";

const PEOPLE_ROOM_TAG_PREFIX = "people-room:";

export type RelocateMode = "move" | "copy";

export type RelocateSource =
  | { kind: "session"; id: string }
  | { kind: "channel"; id: string }
  | { kind: "server"; id: string; placeId: string };

export interface RelocateTarget {
  placeId: string;
  projectId: string | null;
}

export async function relocateRoom(
  mode: RelocateMode,
  source: RelocateSource,
  target: RelocateTarget,
): Promise<void> {
  const project = target.projectId ? ((await getProject(target.projectId)) ?? null) : null;
  if (target.projectId && !project) throw new Error("проект не найден");
  const sourcePlaceId = await sourcePlace(source);
  if (!relocateTargetAllowed(target.placeId, project, sourcePlaceId, source.kind === "server")) {
    throw new Error("сюда перенести нельзя");
  }
  if (source.kind === "session") await relocateSession(mode, source.id, target, project);
  else if (source.kind === "channel") await relocateLocalChannel(mode, source.id, target, project);
  else await relocateServerRoom(mode, source, target, project);
  await loadSessions();
}

async function sourcePlace(source: RelocateSource): Promise<string> {
  if (source.kind === "server") return source.placeId;
  if (source.kind === "channel") {
    const room = (await listRooms()).find((item) => item.id === source.id);
    if (!room) throw new Error("канал не найден");
    return room.placeId;
  }
  const session = await getSession(source.id);
  if (!session) throw new Error("чат не найден");
  return placeIdOfStoredSession(session);
}

async function placeIdOfStoredSession(session: Session): Promise<string> {
  const place = placeOfSession(session);
  if (place.kind === "local") return LOCAL_PLACE_ID;
  if (place.placeId) return place.placeId;
  const servers = await listServers();
  if (servers.length === 1) return servers[0]!.id;
  throw new Error("место чата не найдено");
}

function peopleRoomIdOf(session: Session): string | null {
  const tag = session.tags?.find((item) => item.startsWith(PEOPLE_ROOM_TAG_PREFIX));
  return tag ? tag.slice(PEOPLE_ROOM_TAG_PREFIX.length) : null;
}

async function relocateSession(
  mode: RelocateMode,
  sessionId: string,
  target: RelocateTarget,
  project: Project | null,
): Promise<void> {
  const session = await getSession(sessionId);
  if (!session) throw new Error("чат не найден");
  const peopleRoomId = peopleRoomIdOf(session);
  if (peopleRoomId) {
    const placeId = await placeIdOfStoredSession(session);
    await relocateServerRoom(mode, { id: peopleRoomId, placeId }, target, project);
    return;
  }
  const fromPlaceId = await placeIdOfStoredSession(session);
  if (mode === "move" && fromPlaceId === target.placeId) {
    await setSessionProject(session, project);
    return;
  }
  if (mode === "move" && session.serverId && !session.serverOwned) {
    throw new Error("этот серверный чат можно только скопировать");
  }
  let copy: Session | null = null;
  try {
    copy = await copySessionToPlace(session, target, project);
    if (mode === "move") {
      const removed = await removeSession(session.id);
      if (removed.message) throw new Error(removed.message);
    }
  } catch (error) {
    if (copy && mode === "move") await removeSession(copy.id);
    throw error;
  }
}

async function setSessionProject(session: Session, project: Project | null): Promise<void> {
  const nextId = project?.id ?? null;
  if ((session.projectId ?? null) === nextId) return;
  if (project) await addSessionToProject(project.id, session.id);
  if (session.projectId && session.projectId !== nextId) {
    await removeSessionFromProject(session.projectId, session.id);
  }
  const fresh = await getSession(session.id);
  if (!fresh?.serverId || !fresh.serverRef) return;
  const server = await getServer(fresh.serverRef);
  if (!server) return;
  const client = await clientFor(server);
  let remoteProject = "";
  if (project?.serverId === server.id) {
    if (!project.remoteId) await syncProjectToServer(project.id);
    remoteProject = (await getProject(project.id))?.remoteId ?? "";
  }
  await client.patch(fresh.serverId, { projectId: remoteProject });
}

async function copySessionToPlace(
  session: Session,
  target: RelocateTarget,
  project: Project | null,
): Promise<Session> {
  const messages = await listMessages(session.id);
  let copy: Session;
  if (target.placeId === LOCAL_PLACE_ID) {
    copy = localCopy(session, project?.id ?? null);
    await putSession(copy);
  } else {
    copy = await createServerSession(target.placeId, session.title, session.agentId);
    copy = {
      ...copy,
      title: session.title,
      tokenMode: session.tokenMode,
      tokenAliases: session.tokenAliases?.map((item) => ({ ...item })),
      ...(session.tags?.length ? { tags: session.tags.filter((tag) => !tag.startsWith(PEOPLE_ROOM_TAG_PREFIX)) } : {}),
      ...(project ? { projectId: project.id } : {}),
    };
    await putSession(copy);
  }
  await copyMessages(messages, copy.id);
  await copyMemberships("chat", session.id, copy.id);
  copy.messageCount = messages.length;
  copy.updatedAt = Date.now();
  await putSession(copy);
  if (project) await addSessionToProject(project.id, copy.id);
  if (copy.serverId) {
    const synced = await syncSessionToServer(copy.id);
    if (!synced) throw new Error("сообщения на сервер не отправились");
  }
  return copy;
}

function localCopy(session: Session, projectId: string | null): Session {
  const now = Date.now();
  const copy: Session = {
    id: newId("sess"),
    agentId: session.agentId,
    title: session.title,
    createdAt: now,
    updatedAt: now,
    messageCount: session.messageCount,
    pinned: false,
    ...(session.tokenMode ? { tokenMode: true } : {}),
    ...(session.tokenAliases?.length ? { tokenAliases: session.tokenAliases.map((item) => ({ ...item })) } : {}),
    ...(session.tags?.length
      ? { tags: session.tags.filter((tag) => !tag.startsWith(PEOPLE_ROOM_TAG_PREFIX)) }
      : {}),
  };
  if (projectId) copy.projectId = projectId;
  return copy;
}

async function copyMessages(messages: readonly Message[], sessionId: string): Promise<void> {
  for (const message of messages) {
    const next: Message = {
      ...message,
      id: newId("msg"),
      sessionId,
    };
    delete next.remoteId;
    delete next.serverId;
    await putMessage(next);
  }
}

async function copyMemberships(
  scope: "chat" | "channel",
  fromId: string,
  toId: string,
): Promise<void> {
  const members = await listMemberships(scope, fromId);
  for (const member of members) {
    await putMembership({ ...member, id: newId("mem"), scopeId: toId });
  }
}

async function relocateLocalChannel(
  mode: RelocateMode,
  roomId: string,
  target: RelocateTarget,
  project: Project | null,
): Promise<void> {
  const room = (await listRooms()).find((item) => item.id === roomId && item.kind === "channel");
  if (!room?.sessionId) throw new Error("канал не найден");
  const session = await getSession(room.sessionId);
  if (!session) throw new Error("канал не найден");
  if (mode === "move" && room.placeId === target.placeId && target.placeId === LOCAL_PLACE_ID) {
    await setSessionProject(session, project);
    await writeChannelProject(room, project?.id ?? null);
    return;
  }
  if (target.placeId === LOCAL_PLACE_ID) {
    await copyLocalChannel(room, session, project);
  } else {
    await copyChannelToServer(room, session, target.placeId, project);
  }
  if (mode === "move") await deleteLocalChannel(room);
}

async function writeChannelProject(room: Room, projectId: string | null): Promise<void> {
  const next = { ...room, updatedAt: Date.now() };
  if (projectId) next.projectId = projectId;
  else delete next.projectId;
  await putRoom(next);
}

async function copyLocalChannel(room: Room, session: Session, project: Project | null): Promise<void> {
  const copy = await copySessionToPlace(
    session,
    { placeId: LOCAL_PLACE_ID, projectId: project?.id ?? null },
    project,
  );
  const now = Date.now();
  const next: Room = {
    ...room,
    id: newId("channel"),
    placeId: LOCAL_PLACE_ID,
    sessionId: copy.id,
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
  if (project) next.projectId = project.id;
  else delete next.projectId;
  await putRoom(next);
  await copyMemberships("channel", room.id, next.id);
}

async function copyChannelToServer(
  room: Room,
  session: Session,
  placeId: string,
  project: Project | null,
): Promise<void> {
  const server = await getServer(placeId);
  if (!server) throw new Error("сервер не найден");
  const client = await clientFor(server);
  const agents = await listAgents();
  const created = await client.createPeopleRoom({
    kind: "channel",
    title: room.title,
    ...(project ? { projectId: await peopleProjectId(project, placeId) } : {}),
  });
  try {
    for (const entry of room.engage ?? []) {
      const agent = agents.find((item) => item.id === entry.memberId);
      await client.addPeopleRoomModel(created.id, entry.memberId, agent?.name || entry.memberId);
    }
    if (room.engage?.length) {
      await client.patchPeopleRoom(created.id, {
        engage: room.engage,
        capTokens: room.capTokens,
        capMoney: room.capMoney,
      });
    }
    await postSessionMessages(client, created.id, await listMessages(session.id));
  } catch (error) {
    await client.deletePeopleRoom(created.id).catch(() => undefined);
    throw error;
  }
}

async function postSessionMessages(
  client: Awaited<ReturnType<typeof clientFor>>,
  roomId: string,
  messages: readonly Message[],
): Promise<void> {
  for (const message of messages) {
    if (message.kind === "thought" || message.kind === "tool_calls") continue;
    const text = message.content.trim();
    if (text) await client.postPersonMessage(roomId, text);
  }
}

/** Проект комнаты людей хранится тем же id, что выбирает форма канала. */
async function peopleProjectId(project: Project, placeId: string): Promise<string> {
  if (placeIdOfProject(project) !== placeId) throw new Error("проект другого места");
  if (project.serverId && !project.remoteId) await syncProjectToServer(project.id);
  return project.id;
}

async function deleteLocalChannel(room: Room): Promise<void> {
  if (room.sessionId) {
    const removed = await removeSession(room.sessionId);
    if (removed.message) throw new Error(removed.message);
  }
  const members = await listMemberships("channel", room.id);
  for (const member of members) await deleteMembership(member.id);
  await deleteRoom(room.id);
}

async function relocateServerRoom(
  mode: RelocateMode,
  source: { id: string; placeId: string },
  target: RelocateTarget,
  project: Project | null,
): Promise<void> {
  if (target.placeId !== source.placeId) throw new Error("серверная комната остаётся на своём сервере");
  const server = await getServer(source.placeId);
  if (!server) throw new Error("сервер не найден");
  const client = await clientFor(server);
  const payload = await client.getPeopleRoom(source.id);
  if (payload.room.kind === "dm" || payload.room.kind === "project") {
    throw new Error("эту комнату перенести нельзя");
  }
  const currentProjectId = await localPeopleProjectId(source.placeId, payload.room.projectId);
  if (mode === "move" && currentProjectId === (project?.id ?? null)) return;
  await copyServerRoom(client, payload, project, source.placeId);
  if (mode === "move") {
    await client.deletePeopleRoom(source.id);
    await dropPeopleShadow(source.placeId, source.id);
  }
}

async function localPeopleProjectId(placeId: string, projectId: string | undefined): Promise<string | null> {
  if (!projectId) return null;
  const projects = await listProjects();
  const local = projects.find((item) => item.id === projectId);
  if (local) return local.id;
  const remote = projects.find((item) => item.serverId === placeId && item.remoteId === projectId);
  return remote?.id ?? projectId;
}

async function copyServerRoom(
  client: Awaited<ReturnType<typeof clientFor>>,
  payload: ServerPeopleRoomPayload,
  project: Project | null,
  placeId: string,
): Promise<string> {
  const created = await client.createPeopleRoom({
    kind: payload.room.kind === "channel" ? "channel" : "chat",
    title: payload.room.title,
    ...(project ? { projectId: await peopleProjectId(project, placeId) } : {}),
    memberIds: payload.members.map((member) => member.personId),
  });
  try {
    for (const model of payload.room.models ?? []) {
      await client.addPeopleRoomModel(created.id, model.memberId, model.name);
    }
    if (payload.room.engage?.length) {
      await client.patchPeopleRoom(created.id, {
        engage: payload.room.engage,
        capTokens: payload.room.capTokens,
        capMoney: payload.room.capMoney,
      });
    }
    for (const message of payload.messages) {
      if (message.content.trim()) await client.postPersonMessage(created.id, message.content);
    }
  } catch (error) {
    await client.deletePeopleRoom(created.id).catch(() => undefined);
    throw error;
  }
  return created.id;
}

async function dropPeopleShadow(placeId: string, roomId: string): Promise<void> {
  const tag = `${PEOPLE_ROOM_TAG_PREFIX}${roomId}`;
  const sessions = await listSessions();
  const shadow = sessions.find((item) => item.tags?.includes(tag) && item.serverRef === placeId);
  if (shadow) await removeSession(shadow.id);
}
