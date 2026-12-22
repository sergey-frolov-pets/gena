/**
 * Клиент серверной части Gena.
 *
 * Сервер — отдельный Go-бинарник (см. `server/`): хранит диалоги и отдаёт их
 * по HTTP с Bearer-токеном. Здесь только сеть и типы, без Vue и без хранилища.
 */

import type { GenaServer } from "@/storage/types";
import { openAgentKey } from "@/crypto/agent-key-cipher";
import { withDeviceHeader } from "@/lib/io/device-id";

export interface ServerInfo {
  name: string;
  version: string;
  sessions: number;
  /** До какого числа сервер доступен (ISO), если сервер это сообщает. */
  accessUntil?: string;
  /** Кем мы вошли: хозяин сервера или гость по коду доступа. */
  role?: "owner" | "guest";
  /** Подпись кода доступа; у владельца — «владелец». */
  label?: string;
  /** Управлять кодами доступа может только владелец. */
  canManageAccess?: boolean;
}

/** Код доступа в списке владельца: сам код сервер не отдаёт, только хеш. */
export interface ServerAccess {
  id: string;
  label: string;
  createdAt: number;
  expiresAt?: number;
  blocked?: boolean;
  lastSeenAt?: number;
  expired?: boolean;
  /** Проекты, к которым ограничен гость. Пусто — весь сервер. */
  projects?: string[];
  /**
   * Область кода: "" — весь сервер, "pii" — только модель поиска ПД.
   * Ключ «только ПД» не видит диалогов и проектов.
   */
  scope?: "" | "pii";
}

/** Человек серверного места. Код доступа в списке не отдаётся целиком. */
export interface ServerPerson {
  id: string;
  name: string;
  accessId?: string;
  status: "owner" | "admin" | "member";
  canAddOwnModel?: boolean;
  createdAt: number;
}

export interface ServerRoomEngage {
  memberId: string;
  limitTokens?: number;
  limitMoney?: number;
}

export interface ServerPeopleRoom {
  id: string;
  kind: "chat" | "project" | "channel" | "dm";
  title: string;
  projectId?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  models?: ServerRoomModel[];
  engage?: ServerRoomEngage[];
  capTokens?: number;
  capMoney?: number;
}

export interface ServerRoomModel {
  memberId: string;
  name: string;
  addedBy: string;
}

export interface ServerRoomMember {
  roomId: string;
  personId: string;
  status: "owner" | "admin" | "member";
  role?: string;
  canAddOwnModel?: boolean;
}

export interface ServerPersonMessage {
  id: string;
  roomId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: number;
}

export interface ServerPeopleRoomPayload {
  room: ServerPeopleRoom;
  members: ServerRoomMember[];
  messages: ServerPersonMessage[];
}

export interface ServerGitFile {
  path: string;
  rev: string;
  content: string;
}

export interface ServerGitRevision {
  rev: string;
  author: string;
  at: number;
  message: string;
}

/** Ответ `/api/pii/health`: сервис ПД поднят и назвал загруженную модель. */
export interface PiiHealth {
  status?: string;
  model: string;
  window?: number;
  stride?: number;
  max_chars?: number;
  init_ms?: number;
}

/** Всё, что нужно, чтобы подключиться к модели ПД на этом сервере. */
export interface PiiProbe {
  /** База для настройки «поиск ПД моделью» — всегда с `/api/pii`. */
  address: string;
  /** Названия моделей: из `/api/pii/v1/models`, иначе из `/health`. */
  models: string[];
  /** Что подставлять в настройку по умолчанию. */
  defaultModel: string;
}

/** Ответ `/api/server`: роль, подпись и счётчики. */
export interface ServerStatus {
  name: string;
  version: string;
  sessions: number;
  projects?: number;
  role: "owner" | "guest";
  canManageAccess: boolean;
  accessId?: string;
  label?: string;
  accessCodes?: number;
  startedAt?: string;
  /** false — гость ограничен проектами из projectScope. */
  scopeAll?: boolean;
  projectScope?: string[];
  /** Владелец видит файлы workspace агента на этой машине. */
  workspace?: boolean;
}

export interface WorkspaceEntry {
  name: string;
  path: string;
  dir: boolean;
  bytes: number;
}

export interface WorkspaceFile {
  path: string;
  content: string;
  encoding: "utf8" | "base64";
}

/** Сколько ждём ответ на проверку связи, прежде чем сказать «не ответил». */
const CHECK_TIMEOUT_MS = 10_000;

/** Проба модели ПД: дольше 5 с не ждём — это подсказка, а не работа. */
const PII_PROBE_TIMEOUT_MS = 5_000;

/** Сессия в том виде, в каком её отдаёт сервер. */
export interface ServerSession {
  id: string;
  title: string;
  agentId?: string;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  tags?: string[];
  tokenMode?: boolean;
  messageCount?: number;
  /** Проект на сервере (id записи проекта). */
  projectId?: string;
  /** Кто создал диалог на сервере: пусто — владелец, иначе id кода доступа. */
  ownerId?: string;
  /** Может ли гость писать: `all` — да, `view` — только смотреть. */
  continuation?: "all" | "view";
  /** Саммари сессии, если считали; `stale` — сообщения изменились. */
  summary?: ServerSummary | null;
}

/** Саммари на сервере: текст + ревизия исходника. */
export interface ServerSummary {
  text: string;
  model?: string;
  updatedAt: number;
  revision?: string;
  stale?: boolean;
  characters?: number;
}

/** Проект на сервере: имя, состав, саммари. */
export interface ServerProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  sessionIds?: string[];
  summary?: ServerSummary | null;
  /** Беклог проекта: markdown «сделано / в работе / предстоит». */
  backlog?: string;
  /** Когда беклог правили последний раз (мс). */
  backlogAt?: number;
  messageCount?: number;
}

/** Артефакт проекта на сервере. */
export interface ServerArtifact {
  id: string;
  projectId: string;
  sessionId?: string;
  messageId?: string;
  origin?: "message" | "agent" | "upload";
  name: string;
  kind?: "text" | "image" | "document" | "archive" | "other";
  mime?: string;
  bytes: number;
  sha256?: string;
  version: number;
  note?: string;
  pinned?: boolean;
  author?: string;
  createdAt: number;
}

export interface ServerArtifactLimits {
  maxFileBytes: number;
  maxPerProject: number;
  maxTotalBytes: number;
}

export interface ServerArtifactStats {
  projectCount: number;
  projectBytes: number;
  totalCount: number;
  totalBytes: number;
}

export interface ServerArtifactList {
  items: ServerArtifact[];
  stats: ServerArtifactStats;
  limits: ServerArtifactLimits;
}

export interface ServerSearchHit {
  kind: "session" | "room";
  sessionId?: string;
  roomId?: string;
  messageId?: string;
  projectId?: string;
  title: string;
  snippet: string;
  updatedAt: number;
}

export interface ServerMessage {
  id: string;
  sessionId?: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: number;
  kind?: "text" | "thought" | "tool_calls";
  model?: string;
  responderId?: string;
  serverId?: string;
  editedAt?: number;
  usage?: unknown;
  attachments?: unknown;
}

export interface ServerSessionPayload {
  session: ServerSession;
  messages: ServerMessage[];
}

export class GenaServerError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
    this.name = "GenaServerError";
  }
}

/** Адрес без хвоста `/api` и без завершающего слеша: `https://host` или `http://ip:8787`. */
export function normalizeServerUrl(input: string): string {
  let value = String(input ?? "").trim();
  if (!value) return "";
  if (!/^https?:\/\//i.test(value)) {
    // Локальный адрес по http, всё остальное — по https.
    value = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(value) ? `http://${value}` : `https://${value}`;
  }
  value = value.replace(/\/+$/, "");
  value = value.replace(/\/api$/i, "");
  return value;
}

async function request<T>(
  base: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = withDeviceHeader(new Headers(init.headers));
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { ...init, headers });
  } catch (e) {
    throw new GenaServerError(e instanceof Error ? `сеть: ${e.message}` : "сеть недоступна");
  }

  if (!response.ok) {
    let detail = `код ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) detail = payload.error;
    } catch {
      // Тело не JSON — оставляем код ответа.
    }
    throw new GenaServerError(detail, response.status);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GenaServerError("сервер ответил не JSON");
  }
}

/**
 * https-страница не может обратиться к http-серверу: браузер режет запрос молча,
 * и в интерфейсе это выглядит как «кнопка не работает». Ловим заранее и объясняем.
 * Localhost браузеры прощают — там проверка разрешена.
 */
export function blockedByMixedContent(url: string, pageProtocol: string): boolean {
  if (pageProtocol !== "https:") return false;
  if (!/^http:\/\//i.test(url)) return false;
  const host = url
    .replace(/^http:\/\//i, "")
    .split(/[/?#]/)[0]
    .split(":")[0]
    .toLowerCase();
  return !(host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost"));
}

/** Проверка связи до сохранения: health открыт, токен проверяется не здесь. */
export async function checkGenaServer(
  url: string,
  token: string,
  options: { timeoutMs?: number; pageProtocol?: string } = {},
): Promise<ServerInfo> {
  const base = normalizeServerUrl(url);
  if (!base) throw new GenaServerError("адрес пустой");
  const pageProtocol =
    options.pageProtocol ?? (typeof location === "undefined" ? "" : location.protocol);
  if (blockedByMixedContent(base, pageProtocol)) {
    throw new GenaServerError(
      "страница открыта по https, а адрес сервера — http: браузер блокирует такой запрос. Укажи https-адрес",
    );
  }

  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const info = await request<{
      ok?: boolean;
      name?: string;
      version?: string;
      sessions?: number;
      accessUntil?: string;
    }>(base, token, "/api/health", controller ? { signal: controller.signal } : {});
    if (!info || info.ok !== true) {
      throw new GenaServerError("ответ не похож на Gena server");
    }
    const result: ServerInfo = {
      name: info.name || "Gena server",
      version: info.version || "",
      sessions: Number(info.sessions) || 0,
      accessUntil:
        typeof info.accessUntil === "string" && info.accessUntil.trim() ? info.accessUntil : undefined,
    };
    // Здоровье открыто всем, а роль знает только /api/server: там же проверяется
    // сам токен. Пустой токен — сервер без пароля, значит владелец.
    if (token.trim()) {
      const status = await request<ServerStatus | { role?: string; label?: string; canManageAccess?: boolean }>(
        base,
        token,
        "/api/server",
        controller ? { signal: controller.signal } : {},
      );
      const role = status?.role === "guest" ? "guest" : "owner";
      result.role = role;
      result.label = status?.label || undefined;
      result.canManageAccess = role === "owner" && status?.canManageAccess !== false;
    } else {
      result.role = "owner";
      result.canManageAccess = true;
    }
    return result;
  } catch (e) {
    if (controller?.signal.aborted) {
      throw new GenaServerError(`сервер не ответил за ${Math.round(timeoutMs / 1000)} с`);
    }
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class GenaServerClient {
  constructor(readonly url: string, readonly token: string) {}

  list(): Promise<ServerSession[]> {
    return request<ServerSession[]>(this.url, this.token, "/api/sessions");
  }

  search(query: string): Promise<{ hits: ServerSearchHit[] }> {
    const params = new URLSearchParams({ q: query });
    return request<{ hits: ServerSearchHit[] }>(this.url, this.token, "/api/search?" + params.toString());
  }

  create(title: string, agentId = ""): Promise<ServerSession> {
    return request<ServerSession>(this.url, this.token, "/api/sessions", {
      method: "POST",
      body: JSON.stringify({ title, agentId }),
    });
  }

  get(id: string): Promise<ServerSessionPayload> {
    return request<ServerSessionPayload>(
      this.url,
      this.token,
      `/api/sessions/${encodeURIComponent(id)}`,
    );
  }

  importSession(
    id: string,
    session: {
      title?: string;
      agentId?: string;
      pinned?: boolean;
      tags?: string[];
      tokenMode?: boolean;
      projectId?: string;
      summary?: { text: string; model?: string; updatedAt?: number } | null;
    },
    messages: ServerMessage[],
  ): Promise<ServerSession> {
    return request<ServerSession>(
      this.url,
      this.token,
      `/api/sessions/${encodeURIComponent(id)}/import`,
      { method: "POST", body: JSON.stringify({ session, messages }) },
    );
  }

  append(id: string, message: Partial<ServerMessage>): Promise<ServerMessage> {
    return request<ServerMessage>(
      this.url,
      this.token,
      `/api/sessions/${encodeURIComponent(id)}/messages`,
      { method: "POST", body: JSON.stringify(message) },
    );
  }

  patch(
    id: string,
    body: {
      title?: string;
      pinned?: boolean;
      tags?: string[];
      projectId?: string;
      /** `all` — гость продолжает диалог, `view` — только читает. */
      continuation?: "all" | "view";
    },
  ): Promise<ServerSession> {
    return request<ServerSession>(this.url, this.token, this.path("/api/sessions", id), {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  // ---------- Люди и комнаты места ----------

  listPeople(): Promise<ServerPerson[]> {
    return request<ServerPerson[]>(this.url, this.token, "/api/people");
  }

  addPerson(body: {
    name: string;
    accessId: string;
    status?: "admin" | "member";
    canAddOwnModel?: boolean;
  }): Promise<ServerPerson> {
    return request<ServerPerson>(this.url, this.token, "/api/people", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  listPeopleRooms(): Promise<ServerPeopleRoom[]> {
    return request<ServerPeopleRoom[]>(this.url, this.token, "/api/rooms");
  }

  createPeopleRoom(body: {
    kind: "chat" | "project" | "channel" | "dm";
    title: string;
    projectId?: string;
    memberIds?: string[];
  }): Promise<ServerPeopleRoom> {
    return request<ServerPeopleRoom>(this.url, this.token, "/api/rooms", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  getPeopleRoom(id: string): Promise<ServerPeopleRoomPayload> {
    return request<ServerPeopleRoomPayload>(this.url, this.token, this.path("/api/rooms", id));
  }

  addPeopleRoomMember(id: string, personId: string, status?: "admin" | "member"): Promise<ServerRoomMember> {
    return request<ServerRoomMember>(this.url, this.token, this.path("/api/rooms", id) + "/members", {
      method: "POST",
      body: JSON.stringify({ personId, status }),
    });
  }

  postPersonMessage(id: string, content: string): Promise<ServerPersonMessage> {
    return request<ServerPersonMessage>(this.url, this.token, this.path("/api/rooms", id) + "/messages", {
      method: "POST",
      body: JSON.stringify({ content }),
    });
  }

  addPeopleRoomModel(id: string, memberId: string, name: string): Promise<ServerRoomModel> {
    return request<ServerRoomModel>(this.url, this.token, this.path("/api/rooms", id) + "/models", {
      method: "POST",
      body: JSON.stringify({ memberId, name }),
    });
  }

  patchPeopleRoom(
    id: string,
    body: { engage: ServerRoomEngage[]; capTokens?: number; capMoney?: number },
  ): Promise<ServerPeopleRoom> {
    return request<ServerPeopleRoom>(this.url, this.token, this.path("/api/rooms", id), {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  deletePeopleRoom(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, this.path("/api/rooms", id), {
      method: "DELETE",
    });
  }

  patchPeopleRoomMember(id: string, personId: string, role: string): Promise<ServerRoomMember> {
    return request<ServerRoomMember>(
      this.url,
      this.token,
      this.path("/api/rooms", id) + "/members/" + encodeURIComponent(personId),
      { method: "PATCH", body: JSON.stringify({ role }) },
    );
  }

  // ---------- Git артефактов серверного проекта ----------

  listProjectGit(projectId: string): Promise<{ files: string[] }> {
    return request<{ files: string[] }>(this.url, this.token, this.path("/api/projects", projectId) + "/git");
  }

  projectGitLog(projectId: string): Promise<{ items: ServerGitRevision[] }> {
    return request<{ items: ServerGitRevision[] }>(
      this.url,
      this.token,
      this.path("/api/projects", projectId) + "/git/log",
    );
  }

  /** Zip папки репозитория. Пустой path — весь проект. */
  async fetchProjectGitZip(projectId: string, path = ""): Promise<Blob> {
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    let url = this.url + this.path("/api/projects", projectId) + "/git/zip";
    if (path) url += "?path=" + encodeURIComponent(path);
    const response = await fetch(url, { headers });
    if (!response.ok) throw new GenaServerError(`код ${response.status}`, response.status);
    return response.blob();
  }

  getProjectGitFile(projectId: string, path: string, rev = ""): Promise<ServerGitFile> {
    const query = new URLSearchParams({ path });
    if (rev) query.set("rev", rev);
    return request<ServerGitFile>(
      this.url,
      this.token,
      this.path("/api/projects", projectId) + "/git/file?" + query.toString(),
    );
  }

  projectGitHistory(projectId: string, path: string): Promise<{ items: ServerGitRevision[] }> {
    const query = new URLSearchParams({ path });
    return request<{ items: ServerGitRevision[] }>(
      this.url,
      this.token,
      this.path("/api/projects", projectId) + "/git/history?" + query.toString(),
    );
  }

  saveProjectGitFile(
    projectId: string,
    body: { path: string; content: string; base: string; message: string },
  ): Promise<ServerGitFile> {
    return request<ServerGitFile>(this.url, this.token, this.path("/api/projects", projectId) + "/git/file", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  restoreProjectGitFile(
    projectId: string,
    body: { path: string; rev: string; base: string; message: string },
  ): Promise<ServerGitFile> {
    return request<ServerGitFile>(this.url, this.token, this.path("/api/projects", projectId) + "/git/restore", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  // ---------- Доступы ----------

  /** Роль, подпись и права текущего токена. */
  status(): Promise<ServerStatus> {
    return request<ServerStatus>(this.url, this.token, "/api/server");
  }

  listWorkspace(path = ""): Promise<{ items: WorkspaceEntry[] }> {
    const query = path ? "?path=" + encodeURIComponent(path) : "";
    return request<{ items: WorkspaceEntry[] }>(this.url, this.token, "/api/workspace" + query);
  }

  getWorkspaceFile(path: string): Promise<WorkspaceFile> {
    return request<WorkspaceFile>(
      this.url,
      this.token,
      "/api/workspace/file?path=" + encodeURIComponent(path),
    );
  }

  putWorkspaceFile(path: string, content: string, encoding: "utf8" | "base64" = "utf8"): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, "/api/workspace/file", {
      method: "PUT",
      body: JSON.stringify({ path, content, encoding }),
    });
  }

  mkdirWorkspace(path: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, "/api/workspace/dir", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  }

  renameWorkspace(path: string, to: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, "/api/workspace/rename", {
      method: "POST",
      body: JSON.stringify({ path, to }),
    });
  }

  deleteWorkspace(path: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, "/api/workspace?path=" + encodeURIComponent(path), {
      method: "DELETE",
    });
  }

  async downloadWorkspace(path: string): Promise<Blob> {
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    const response = await fetch(this.url + "/api/workspace/download?path=" + encodeURIComponent(path), { headers });
    if (!response.ok) throw new GenaServerError(`код ${response.status}`, response.status);
    return response.blob();
  }

  /** Только владелец: список кодов. Гость получит 403. */
  listAccess(): Promise<{ items: ServerAccess[]; max: number }> {
    return request<{ items: ServerAccess[]; max: number }>(this.url, this.token, "/api/access");
  }

  /**
   * Код возвращается один раз — в `access.json` остаётся только хеш.
   * `scope: "pii"` — ключ только для модели поиска ПД.
   */
  createAccess(
    label: string,
    expiresAt = 0,
    projects: string[] = [],
    scope: "" | "pii" = "",
  ): Promise<{ access: ServerAccess; code: string }> {
    return request<{ access: ServerAccess; code: string }>(this.url, this.token, "/api/access", {
      method: "POST",
      body: JSON.stringify({ label, expiresAt, projects, scope }),
    });
  }

  patchAccess(
    id: string,
    body: {
      label?: string;
      blocked?: boolean;
      expiresAt?: number;
      projects?: string[];
      scope?: "" | "pii";
    },
  ): Promise<ServerAccess> {
    return request<ServerAccess>(this.url, this.token, this.path("/api/access", id), {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  deleteAccess(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, this.path("/api/access", id), {
      method: "DELETE",
    });
  }

  // ---------- Модель поиска ПД ----------

  /**
   * Есть ли на сервере модель ПД. `null` — прокси не ответил: сервис ПД
   * не развёрнут, выключен или ключ не владельца. Подсказка нужна только
   * владельцу, поэтому «не смогли» и «нет модели» не различаем.
   */
  async piiProbe(timeoutMs = PII_PROBE_TIMEOUT_MS): Promise<PiiProbe | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const health = await request<PiiHealth>(this.url, this.token, "/api/pii/health", {
        signal: ctrl.signal,
      });
      let models: string[] = [];
      try {
        const list = await request<{ data?: Array<{ id?: string }> }>(
          this.url,
          this.token,
          "/api/pii/v1/models",
          { signal: ctrl.signal },
        );
        models = (list?.data ?? [])
          .map((item) => String(item?.id ?? "").trim())
          .filter(Boolean);
      } catch {
        // Сервис ПД без /v1/models — берём имя из health.
      }
      const defaultModel = String(health?.model ?? "").trim();
      if (defaultModel && !models.includes(defaultModel)) models = [defaultModel, ...models];
      if (!models.length) return null;
      return {
        address: this.url + "/api/pii",
        models,
        defaultModel: defaultModel || models[0],
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Проекты ----------

  listProjects(): Promise<ServerProject[]> {
    return request<ServerProject[]>(this.url, this.token, "/api/projects");
  }

  createProject(name: string, sessionIds: string[] = []): Promise<ServerProject> {
    return request<ServerProject>(this.url, this.token, "/api/projects", {
      method: "POST",
      body: JSON.stringify({ name, sessionIds }),
    });
  }

  getProject(id: string): Promise<ServerProject> {
    return request<ServerProject>(this.url, this.token, this.path("/api/projects", id));
  }

  patchProject(
    id: string,
    body: { name?: string; sessionIds?: string[]; backlog?: string; backlogAt?: number },
  ): Promise<ServerProject> {
    return request<ServerProject>(this.url, this.token, this.path("/api/projects", id), {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  removeProject(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, this.path("/api/projects", id), {
      method: "DELETE",
    });
  }

  // ---------- Артефакты проекта ----------

  listArtifacts(projectId: string): Promise<ServerArtifactList> {
    return request<ServerArtifactList>(
      this.url,
      this.token,
      this.path("/api/projects", projectId) + "/artifacts",
    );
  }

  putArtifact(
    projectId: string,
    body: {
      name: string;
      /** Содержимое в base64: JSON, без multipart. */
      data: string;
      mime?: string;
      kind?: string;
      sessionId?: string;
      messageId?: string;
      origin?: string;
      note?: string;
      pinned?: boolean;
    },
  ): Promise<ServerArtifact> {
    return request<ServerArtifact>(
      this.url,
      this.token,
      this.path("/api/projects", projectId) + "/artifacts",
      { method: "POST", body: JSON.stringify(body) },
    );
  }

  patchArtifact(
    projectId: string,
    id: string,
    body: { name?: string; note?: string; pinned?: boolean },
  ): Promise<ServerArtifact> {
    return request<ServerArtifact>(
      this.url,
      this.token,
      this.artifactPath(projectId, id),
      { method: "PATCH", body: JSON.stringify(body) },
    );
  }

  removeArtifact(projectId: string, id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(
      this.url,
      this.token,
      this.artifactPath(projectId, id),
      { method: "DELETE" },
    );
  }

  /** Содержимое артефакта: бинарный ответ, поэтому мимо JSON-хелпера. */
  async fetchArtifact(projectId: string, id: string): Promise<Blob> {
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    const response = await fetch(this.url + this.artifactPath(projectId, id), { headers });
    if (!response.ok) throw new GenaServerError(`код ${response.status}`, response.status);
    return response.blob();
  }

  /** Zip выбранных артефактов (пусто — всех). */
  async fetchArtifactZip(projectId: string, ids: string[] = []): Promise<Blob> {
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    let path = this.path("/api/projects", projectId) + "/artifacts.zip";
    if (ids.length > 0) path += "?ids=" + encodeURIComponent(ids.join(","));
    const response = await fetch(this.url + path, { headers });
    if (!response.ok) throw new GenaServerError(`код ${response.status}`, response.status);
    return response.blob();
  }

  getArtifactLimits(): Promise<ServerArtifactLimits> {
    return request<ServerArtifactLimits>(this.url, this.token, "/api/artifacts/limits");
  }

  setArtifactLimits(limits: ServerArtifactLimits): Promise<ServerArtifactLimits> {
    return request<ServerArtifactLimits>(this.url, this.token, "/api/artifacts/limits", {
      method: "PATCH",
      body: JSON.stringify(limits),
    });
  }

  private artifactPath(projectId: string, id: string): string {
    return this.path("/api/projects", projectId) + "/artifacts/" + encodeURIComponent(id);
  }

  /** Саммари сессии: текст считает клиент, сервер хранит и проверяет ревизию. */
  putSessionSummary(id: string, text: string, model = ""): Promise<ServerSession> {
    return request<ServerSession>(
      this.url,
      this.token,
      this.path("/api/sessions", id) + "/summary",
      { method: "POST", body: JSON.stringify({ text, model }) },
    );
  }

  removeSessionSummary(id: string): Promise<ServerSession> {
    return request<ServerSession>(
      this.url,
      this.token,
      this.path("/api/sessions", id) + "/summary",
      { method: "DELETE" },
    );
  }

  putProjectSummary(id: string, text: string, model = ""): Promise<ServerProject> {
    return request<ServerProject>(
      this.url,
      this.token,
      this.path("/api/projects", id) + "/summary",
      { method: "POST", body: JSON.stringify({ text, model }) },
    );
  }

  removeProjectSummary(id: string): Promise<ServerProject> {
    return request<ServerProject>(
      this.url,
      this.token,
      this.path("/api/projects", id) + "/summary",
      { method: "DELETE" },
    );
  }

  /** Путь с экранированием id: без шаблонных строк, чтобы не мешал guard. */
  private path(prefix: string, id: string): string {
    return prefix + "/" + encodeURIComponent(id);
  }

  remove(id: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(this.url, this.token, `/api/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  /** Прямая ссылка на markdown-файл: нужен токен, поэтому качаем через fetch. */
  exportUrl(id: string): string {
    return `${this.url}/api/sessions/${encodeURIComponent(id)}/export.md`;
  }

  async exportMarkdown(id: string): Promise<string> {
    const headers = withDeviceHeader(new Headers());
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    const response = await fetch(this.exportUrl(id), { headers });
    if (!response.ok) throw new GenaServerError(`код ${response.status}`, response.status);
    return response.text();
  }
}

/** Токен сервера в открытом виде — для вызовов вне клиента (push, снимки). */
export async function openToken(server: GenaServer, token?: string): Promise<string> {
  return token ?? (await openAgentKey(server.sealedToken, server.id));
}

/** Клиент по записи сервера; токен расшифровывается ключом устройства. */
export async function clientFor(
  server: GenaServer,
  token?: string,
): Promise<GenaServerClient> {
  return new GenaServerClient(normalizeServerUrl(server.url), await openToken(server, token));
}
