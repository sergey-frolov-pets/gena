/**
 * Проекты Gena: группы сессий с общим саммари.
 *
 * Проект живёт локально (IndexedDB) и, если он привязан к серверу,
 * зеркалится туда: имя, состав и саммари. Сессии в проекте хранятся
 * локальными id, на сервер уходят их серверные id — поэтому проект остаётся
 * осмысленным и на другом устройстве.
 */

import { newId } from "@/shared/id";
import { clientFor, GenaServerError, type ServerProject } from "@/lib/server/gena-server";
import {
  deleteArtifactsByProject,
  deleteProject as dbDeleteProject,
  deleteSession,
  getServer,
  getSession,
  listMessages,
  listProjects,
  listRooms,
  listServers,
  listSessions,
  putProject,
  putRoom,
  putSession,
} from "@/storage/db";
import type { CachedSummary, Project, Session } from "@/storage/types";
import type { Message } from "@/storage/types";

export const PROJECT_NAME_LIMIT = 120;

export function cleanProjectName(name: string): string {
  const value = String(name ?? "").replace(/\s+/g, " ").trim();
  return value.slice(0, PROJECT_NAME_LIMIT) || "Проект";
}

/**
 * Сколько диалогов в каждом проекте. `loose` — диалоги без проекта, они
 * стоят отдельной строкой «Без проекта».
 */
export function countByProject(
  sessions: Pick<Session, "projectId">[],
): { counts: Record<string, number>; loose: number } {
  const counts: Record<string, number> = {};
  let loose = 0;
  for (const session of sessions) {
    if (session.projectId) counts[session.projectId] = (counts[session.projectId] ?? 0) + 1;
    else loose += 1;
  }
  return { counts, loose };
}

/**
 * Сессии проекта в порядке «свежие сверху».
 *
 * Канон состава — `session.projectId`: проект не хранит истину, а `sessionIds`
 * остаётся производным полем (старые записи, серверная синхронизация).
 * Если привязок ещё нет — данные до миграции, читаем по `sessionIds`.
 */
export function projectSessions(project: Project, sessions: Session[]): Session[] {
  const own = sessions.filter((session) => session.projectId === project.id);
  if (own.length > 0) return own.sort((a, b) => b.updatedAt - a.updatedAt);
  const index = new Map(sessions.map((session) => [session.id, session]));
  return project.sessionIds
    .map((id) => index.get(id))
    .filter((session): session is Session => Boolean(session))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createProject(name: string, sessionIds: string[] = []): Promise<Project> {
  const now = Date.now();
  const project: Project = {
    id: newId("proj"),
    name: cleanProjectName(name),
    createdAt: now,
    updatedAt: now,
    sessionIds: [],
  };
  await putProject(project);
  if (sessionIds.length > 0) {
    return setProjectSessions(project.id, sessionIds);
  }
  return project;
}

/**
 * Проект сразу на сервере: сначала создаём удалённо, потом локальную копию.
 * Если сервер не ответил — локальной записи нет, нечего синхронизировать потом.
 */
export async function createServerProject(serverId: string, name: string): Promise<Project> {
  const server = await getServer(serverId);
  if (!server) throw new Error("сервер не найден");
  const client = await clientFor(server);
  const cleaned = cleanProjectName(name);
  const remote = await client.createProject(cleaned);
  const now = Date.now();
  const project: Project = {
    id: newId("proj"),
    name: cleanProjectName(remote.name || cleaned),
    createdAt: remote.createdAt || now,
    updatedAt: remote.updatedAt || now,
    sessionIds: [],
    serverId: server.id,
    remoteId: remote.id,
    ...(remote.summary ? { summary: toCached(remote.summary) } : {}),
    ...(typeof remote.messageCount === "number" ? { messageCount: remote.messageCount } : {}),
  };
  await putProject(project);
  return project;
}

/**
 * Подтянуть проекты с подключённых серверов в локальное хранилище.
 *
 * Уже известные (пара serverId+remoteId) обновляют имя и саммари; новые
 * появляются в шапке. Без этого проект, созданный на другом устройстве,
 * виден только у сессий, но не как папка.
 */
export async function pullServerProjects(): Promise<number> {
  const servers = await listServers();
  let added = 0;
  for (const server of servers) {
    let remote: ServerProject[];
    try {
      remote = await (await clientFor(server)).listProjects();
    } catch {
      continue;
    }
    if (!Array.isArray(remote)) continue;
    for (const item of remote) {
      if (!item?.id) continue;
      const existing = await projectByRemoteId(server.id, item.id);
      if (existing) {
        let dirty = false;
        const nextName = cleanProjectName(item.name || existing.name);
        if (nextName !== existing.name) {
          existing.name = nextName;
          dirty = true;
        }
        if (item.summary?.text) {
          existing.summary = toCached(item.summary);
          dirty = true;
        }
        if (typeof item.messageCount === "number" && item.messageCount !== existing.messageCount) {
          existing.messageCount = item.messageCount;
          dirty = true;
        }
        if (dirty) {
          existing.updatedAt = Math.max(existing.updatedAt, item.updatedAt || 0);
          await putProject(existing);
        }
        continue;
      }
      const now = Date.now();
      await putProject({
        id: newId("proj"),
        name: cleanProjectName(item.name || "Проект"),
        createdAt: item.createdAt || now,
        updatedAt: item.updatedAt || now,
        sessionIds: [],
        serverId: server.id,
        remoteId: item.id,
        ...(item.summary ? { summary: toCached(item.summary) } : {}),
        ...(typeof item.messageCount === "number" ? { messageCount: item.messageCount } : {}),
      });
      added += 1;
    }
  }
  return added;
}

/** Удалить проект на сервере. Локальную копию не трогает. */
export async function deleteRemoteProject(project: Project): Promise<boolean> {
  if (!project.serverId || !project.remoteId) return false;
  const server = await getServer(project.serverId);
  if (!server) return false;
  try {
    const client = await clientFor(server);
    await client.removeProject(project.remoteId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Состав проекта: канон — `session.projectId`, `project.sessionIds` пересчитывается.
 *
 * Повторы и несуществующие сессии отбрасываются. Сессии, которые были в проекте,
 * но не попали в список, открепляются — даже если `sessionIds` успел разойтись
 * с реальностью (раньше это условие оставляло «висячие» привязки).
 */
export async function setProjectSessions(id: string, sessionIds: string[]): Promise<Project> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  const sessions = await listSessions();
  const known = new Set(sessions.map((session) => session.id));
  const next: string[] = [];
  for (const sessionId of sessionIds) {
    if (known.has(sessionId) && !next.includes(sessionId)) next.push(sessionId);
  }
  const inside = new Set(next);
  for (const session of sessions) {
    const shouldBe = inside.has(session.id);
    const isIn = session.projectId === id;
    if (shouldBe && !isIn) {
      await putSession({ ...session, projectId: id });
    } else if (!shouldBe && isIn) {
      const copy = { ...session };
      delete copy.projectId;
      await putSession(copy);
    }
  }
  project.sessionIds = next;
  project.updatedAt = Date.now();
  await putProject(project);
  await syncChannelRoomProjects(await listSessions());
  return project;
}

/** Канал остаётся каналом: проект комнаты следует за проектом его сессии. */
async function syncChannelRoomProjects(sessions: Session[]): Promise<void> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const rooms = await listRooms();
  for (const room of rooms) {
    if (room.kind !== "channel" || !room.sessionId) continue;
    const session = byId.get(room.sessionId);
    if (!session) continue;
    const next = session.projectId;
    if ((room.projectId ?? undefined) === next) continue;
    const updated = { ...room, updatedAt: Date.now() };
    if (next) updated.projectId = next;
    else delete updated.projectId;
    await putRoom(updated);
  }
}

export async function addSessionToProject(id: string, sessionId: string): Promise<Project> {
  const [projects, sessions] = await Promise.all([listProjects(), listSessions()]);
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  const current = projectSessions(project, sessions).map((session) => session.id);
  if (current.includes(sessionId)) return project;
  return setProjectSessions(id, [...current, sessionId]);
}

/**
 * Пересчитать `sessionIds` по привязкам сессий — производное поле после
 * создания сессии в проекте. Возвращает проект, если он существует.
 */
export async function syncProjectSessionIds(id: string): Promise<Project | undefined> {
  const [projects, sessions] = await Promise.all([listProjects(), listSessions()]);
  const project = projects.find((item) => item.id === id);
  if (!project) return undefined;
  const ids = sessions.filter((session) => session.projectId === id).map((session) => session.id);
  const before = project.sessionIds ?? [];
  const same = ids.length === before.length && ids.every((item) => before.includes(item));
  if (same) return project;
  project.sessionIds = ids;
  project.updatedAt = Date.now();
  await putProject(project);
  return project;
}

/**
 * Приведение старых записей к канону `session.projectId`.
 *
 * Старым сессиям из `sessionIds` проставляем `projectId`, затем `sessionIds`
 * пересчитывается из привязок — производное поле больше не расходится с
 * реальностью. Повторный запуск ничего не меняет.
 */
export async function migrateProjectLinks(): Promise<void> {
  const [projects, sessions] = await Promise.all([listProjects(), listSessions()]);
  if (projects.length === 0) return;
  const byId = new Map(sessions.map((session) => [session.id, session]));
  for (const project of projects) {
    for (const sessionId of project.sessionIds ?? []) {
      const session = byId.get(sessionId);
      if (!session || session.projectId) continue;
      const linked = { ...session, projectId: project.id };
      byId.set(sessionId, linked);
      await putSession(linked);
    }
  }
  for (const project of projects) await syncProjectSessionIds(project.id);
  await syncChannelRoomProjects(await listSessions());
}

export async function removeSessionFromProject(id: string, sessionId: string): Promise<Project> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  return setProjectSessions(
    id,
    project.sessionIds.filter((item) => item !== sessionId),
  );
}

export async function renameProject(id: string, name: string): Promise<Project> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  project.name = cleanProjectName(name);
  project.updatedAt = Date.now();
  await putProject(project);
  return project;
}

/** Правка полей проекта: имя, цвет, описание, контекст, беклог, галочки подстановки. */
export async function updateProject(
  id: string,
  patch: {
    name?: string;
    color?: string;
    description?: string;
    context?: string;
    backlog?: string;
    /** Когда правка сделана (мс). По умолчанию — сейчас. */
    backlogAt?: number;
    injectSummary?: boolean;
    injectBacklog?: boolean;
    roles?: { id: string; name: string }[];
  },
): Promise<Project> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  if (patch.name !== undefined) project.name = cleanProjectName(patch.name);
  if (patch.color !== undefined) project.color = patch.color.trim() || undefined;
  if (patch.description !== undefined) {
    project.description = patch.description.trim().slice(0, 500) || undefined;
  }
  if (patch.context !== undefined) {
    project.context = patch.context.trim().slice(0, 4000) || undefined;
  }
  if (patch.backlog !== undefined) {
    const text = patch.backlog.trim();
    if (text !== (project.backlog ?? "")) project.backlogAt = patch.backlogAt ?? Date.now();
    project.backlog = text || undefined;
  }
  if (patch.injectSummary !== undefined) {
    project.injectSummary = patch.injectSummary || undefined;
  }
  if (patch.injectBacklog !== undefined) {
    project.injectBacklog = patch.injectBacklog || undefined;
  }
  if (patch.roles !== undefined) {
    project.roles = patch.roles
      .map((role) => ({ id: role.id.trim(), name: role.name.trim() }))
      .filter((role) => role.id && role.name);
  }
  project.updatedAt = Date.now();
  await putProject(project);
  return project;
}

/** Что делать с диалогами удаляемого проекта. */
export interface RemoveProjectOptions {
  /** Удалить диалоги проекта вместе с сообщениями, а не отвязать их. */
  withSessions?: boolean;
}

export interface RemoveProjectResult {
  /** Сколько диалогов удалено (0, если проект удаляли без диалогов). */
  removedSessions: number;
}

/**
 * Удаляет проект и его артефакты.
 *
 * С сервером здесь не работаем: удаление серверных копий — забота вызывающего
 * (`ChatView` зовёт `deleteServerSessionsRemote` до этой функции), иначе
 * получился бы цикл импортов `projects ↔ server-sessions`.
 */
export async function removeProject(
  id: string,
  options: RemoveProjectOptions = {},
): Promise<RemoveProjectResult> {
  let removedSessions = 0;
  const sessions = (await listSessions()).filter((session) => session.projectId === id);

  if (options.withSessions) {
    for (const session of sessions) {
      await deleteSession(session.id);
      removedSessions += 1;
    }
  } else {
    // Диалоги остаются: снимаем только привязку к проекту.
    for (const session of sessions) {
      const copy = { ...session };
      delete copy.projectId;
      await putSession(copy);
    }
  }

  // Артефакты проекта уходят вместе с ним: без проекта они никому не видны.
  await deleteArtifactsByProject(id);
  await dbDeleteProject(id);
  return { removedSessions };
}

/** Сохраняет саммари проекта локально и, если проект серверный, на сервере. */
export async function saveProjectSummary(id: string, summary: CachedSummary): Promise<Project> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) throw new Error("проект не найден");
  project.summary = { ...summary, updatedAt: summary.updatedAt || Date.now() };
  project.updatedAt = Date.now();
  await putProject(project);
  if (project.serverId) {
    try {
      const server = await getServer(project.serverId);
      if (server) {
        const client = await clientFor(server);
        const remote = await client.putProjectSummary(
          remoteProjectId(project),
          project.summary.text,
          project.summary.model ?? "",
        );
        if (remote.summary) {
          project.summary = { ...project.summary, ...toCached(remote.summary) };
          await putProject(project);
        }
      }
    } catch {
      // Сервер недоступен — саммари остаётся локальным, синхронизируем позже.
    }
  }
  return project;
}

/** id проекта на сервере: отдельное поле, чтобы не путать с локальным. */
function remoteProjectId(project: Project): string {
  return project.remoteId ?? project.id;
}

function toCached(summary: {
  text: string;
  model?: string;
  updatedAt: number;
  revision?: string;
  stale?: boolean;
  characters?: number;
  coveredMessageCount?: number;
  coveredUntil?: number;
}): CachedSummary {
  return {
    text: summary.text,
    model: summary.model,
    updatedAt: summary.updatedAt,
    revision: summary.revision,
    stale: summary.stale,
    characters: summary.characters,
    coveredMessageCount: summary.coveredMessageCount,
    coveredUntil: summary.coveredUntil,
  };
}

/** Все сессии проекта с сообщениями — для саммари. */
export async function projectWithMessages(
  project: Project,
  sessions: Session[],
): Promise<{ session: Session; messages: Message[] }[]> {
  const own = projectSessions(project, sessions);
  const out: { session: Session; messages: Message[] }[] = [];
  for (const session of own) {
    out.push({ session, messages: await listMessages(session.id) });
  }
  return out;
}

/** Проект по его id на сервере: так серверный диалог находит свой проект. */
export async function projectByRemoteId(
  serverId: string,
  remoteId: string,
): Promise<Project | undefined> {
  const projects = await listProjects();
  return projects.find((item) => item.serverId === serverId && item.remoteId === remoteId);
}

/** Синхронизация проекта с сервером: имя, состав (серверные id), саммари. */
export async function syncProjectToServer(id: string): Promise<boolean> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project?.serverId) return false;
  const server = await getServer(project.serverId);
  if (!server) return false;
  const sessions = await listSessions();
  const remoteIds = projectSessions(project, sessions)
    .map((session) => session.serverId)
    .filter((value): value is string => Boolean(value));
  try {
    const client = await clientFor(server);
    let remoteId = project.remoteId;
    if (remoteId) {
      await client.patchProject(remoteId, { name: project.name, sessionIds: remoteIds });
    } else {
      const created = await client.createProject(project.name, remoteIds);
      remoteId = created.id;
      project.remoteId = created.id;
    }
    // Беклог — отдельной правкой: расхождение с сервером (409) не должно
    // ронять синхронизацию имени и состава. Покажет его `checkProjectBacklog`.
    try {
      const remote = await client.patchProject(remoteId, {
        backlog: project.backlog ?? "",
        backlogAt: project.backlogAt ?? 0,
      });
      // Текст ушёл на сервер — он и есть база для следующего диффа.
      project.backlogBase = project.backlog?.trim() ?? "";
      if (remote.backlogAt) project.backlogAt = remote.backlogAt;
    } catch (error) {
      if (!(error instanceof GenaServerError && error.status === 409)) throw error;
    }
    if (project.summary?.text) {
      await client.putProjectSummary(remoteId, project.summary.text, project.summary.model ?? "");
    }
    project.updatedAt = Date.now();
    await putProject(project);
    // Сессии проекта помечаем на сервере, чтобы со стороны сервера проект был виден.
    for (const session of projectSessions(project, sessions)) {
      if (!session.serverId) continue;
      try {
        await client.patch(session.serverId, { projectId: remoteId });
      } catch {
        // Одна сессия не привязалась — остальные всё равно синхронизируем.
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Кеш саммари сессии: локально и, если диалог серверный, на сервере. */
export async function saveSessionSummary(session: Session, summary: CachedSummary): Promise<void> {
  const copy: Session = {
    ...session,
    summary: { ...summary, updatedAt: summary.updatedAt || Date.now() },
  };
  await putSession(copy);
  if (!session.serverId) return;
  // Какая запись сервера держит диалог, знает serverRef; в старых записях его
  // нет — тогда пробуем серверы по очереди, пока один не примет саммари.
  const servers = await listServers();
  const ordered = session.serverRef
    ? [...servers.filter((item) => item.id === session.serverRef), ...servers.filter((item) => item.id !== session.serverRef)]
    : servers;
  for (const server of ordered) {
    try {
      const client = await clientFor(server);
      const remote = await client.putSessionSummary(
        session.serverId,
        copy.summary!.text,
        copy.summary!.model ?? "",
      );
      copy.serverRef = server.id;
      if (remote.summary) {
        copy.summary = { ...copy.summary, ...toCached(remote.summary) };
      }
      await putSession(copy);
      return;
    } catch {
      continue;
    }
  }
}

/** Свежая копия сессии из хранилища — чтобы не работать с устаревшим объектом. */
export async function freshSession(id: string): Promise<Session | undefined> {
  return getSession(id);
}
