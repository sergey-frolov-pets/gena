/**
 * Слой IndexedDB поверх `idb`.
 *
 * База `gena`, версия 10. Сторы:
 *   agents   (keyPath id)                       — подключения к агентам
 *   sessions (keyPath id, index by-agent, by-updated) — диалоги
 *   messages (keyPath id, index by-session)     — сообщения
 *   usage    (keyPath agentId)                  — счётчик вызовов агента за сутки
 *   queue    (keyPath id)                       — реплики, ждущие ответа агента
 *   tokens   (keyPath id, index by-name-key, by-updated, by-type, by-canonical-key)
 *                                              — справочник подстановок
 *   occurrences (keyPath id, index by-session, by-entity, by-message)
 *                                              — вхождения токенов: где стоял и что было
 *   morph    (keyPath id)                       — скачанный морфологический словарь
 *   audit    (keyPath id, index by-created-at)  — журнал отправок: режим, хост,
 *                                              — число подстановок (без содержимого)
 *   servers  (keyPath id)                       — серверы Gena: адрес и токен
 *   projects (keyPath id, index by-updated)     — проекты: группы сессий + саммари
 *   artifacts (keyPath id, index by-project)    — артефакты проекта: описания
 *   artifactBlobs (keyPath id)                  — содержимое артефактов (Blob)
 *   rooms (keyPath id, index by-place, by-updated) — комнаты мессенджера
 *   memberships (keyPath id, index by-scope)    — состав места и комнаты
 *   subscriptions (keyPath id, index by-kind)   — ручные остатки и сроки
 *
 * Все функции тонкие; бизнес-логика (шифрование, бэкап, очистка) — выше.
 * Схема описана ступенями в `migrations/vN.ts`: каждая добавляет сторы и
 * индексы, которых ещё нет, и не трогает существующие данные. Версия базы —
 * длина этого списка (`migrations/index.ts`), отдельного числа здесь нет.
 */

import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { DB_VERSION, runMigrations } from "./migrations";
import {
  normalizeAgent,
  type Agent,
  type AuditEntry,
  type GenaServer,
  type Message,
  type MorphRecord,
  type PrivacyOccurrence,
  type Project,
  type Session,
  type TokenRecord,
  type UsageRecord,
} from "./types";
import type { QueuedRecord } from "./queue";
import type { Artifact, ArtifactBlobRecord } from "@/domain/artifact";
import { membershipScopeKey, type Membership } from "@/domain/messenger/member";
import type { Room } from "@/domain/messenger/room";
import type { ManualSubscription } from "@/domain/messenger/subscription";
import type { Invite } from "@/domain/messenger/invite";

const DB_NAME = "gena";

export interface GenaDB extends DBSchema {
  agents: {
    key: string;
    value: Agent;
  };
  /** Серверы Gena: адрес и запечатанный токен. */
  servers: {
    key: string;
    value: GenaServer;
  };
  /** Проекты: группы сессий с общим саммари. */
  projects: {
    key: string;
    value: Project;
    indexes: {
      "by-updated": number;
    };
  };
  artifacts: {
    key: string;
    value: Artifact;
    indexes: {
      "by-project": string;
    };
  };
  /** Содержимое артефакта отдельно: список не тянет мегабайты. */
  artifactBlobs: {
    key: string;
    value: ArtifactBlobRecord;
  };
  /** Явно сохранённые комнаты. Старые чаты сюда не копируются. */
  rooms: {
    key: string;
    value: Room;
    indexes: {
      "by-place": string;
      "by-updated": number;
    };
  };
  memberships: {
    key: string;
    value: Membership & { scopeKey: string };
    indexes: {
      "by-scope": string;
    };
  };
  /** Приглашения. Запечатанный ключ в превью не отдаётся. */
  invites: {
    key: string;
    value: Invite;
    indexes: {
      "by-place": string;
    };
  };
  /** Ручные остатки подписок и сроки VPS. Ключей провайдера здесь нет. */
  subscriptions: {
    key: string;
    value: ManualSubscription;
    indexes: {
      "by-kind": string;
    };
  };
  sessions: {
    key: string;
    value: Session;
    indexes: {
      "by-agent": string;
      "by-updated": number;
    };
  };
  messages: {
    key: string;
    value: Message;
    indexes: {
      "by-session": string;
      "by-session-created": [string, number];
    };
  };
  usage: {
    key: string;
    value: UsageRecord;
  };
  queue: {
    key: string;
    value: QueuedRecord;
  };
  tokens: {
    key: string;
    value: TokenRecord;
    indexes: {
      "by-name-key": string;
      "by-updated": number;
      "by-type": string;
      "by-canonical-key": string;
    };
  };
  occurrences: {
    key: string;
    value: PrivacyOccurrence;
    indexes: {
      "by-session": string;
      "by-entity": string;
      "by-message": string;
    };
  };
  morph: {
    key: string;
    value: MorphRecord;
  };
  audit: {
    key: string;
    value: AuditEntry;
    indexes: {
      "by-created-at": number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<GenaDB>> | null = null;

/**
 * Базу не отдали: другая вкладка держит старую версию и не даёт обновиться.
 * Молча ждать в таком случае нельзя — интерфейс показывал бы пустые списки,
 * как будто данные пропали.
 */
export class StorageBlockedError extends Error {
  readonly code = "storage_blocked";

  constructor() {
    super("storage is blocked by another tab");
    this.name = "StorageBlockedError";
  }
}

/** Сколько ждём открытия, прежде чем сказать «не получилось» и дать повтор. */
const OPEN_TIMEOUT_MS = 4_000;

export function getDb(): Promise<IDBPDatabase<GenaDB>> {
  if (!dbPromise) {
    dbPromise = openDatabase();
    // Неудачу не запоминаем: следующая попытка (или кнопка «Повторить»)
    // должна открыть базу заново, а не получить тот же отказ.
    void dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function openDatabase(): Promise<IDBPDatabase<GenaDB>> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => fail(new StorageBlockedError()), OPEN_TIMEOUT_MS);

    openDB<GenaDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, tx) {
        runMigrations({ db, tx, oldVersion });
      },
      /** Наша вкладка мешает обновлению в другой — отпускаем базу сами. */
      blocking() {
        void closeDb();
      },
      /** Другая вкладка держит старую версию — не висим, а честно сообщаем. */
      blocked() {
        fail(new StorageBlockedError());
      },
      terminated() {
        dbPromise = null;
      },
    })
      .then((db) => {
        // Обновление в другой вкладке: закрываемся, чтобы ей не мешать.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      })
      .catch(fail);
  });
}

/** Закрыть соединение и сбросить кэш — для тестов и «полной очистки». */
export async function closeDb(): Promise<void> {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // ignore
    }
  }
  dbPromise = null;
}

/** Сбросить кэш без закрытия (устаревший путь; используйте closeDb). */
export function resetDbCache(): void {
  dbPromise = null;
}

// ---------- Agents ----------

export async function putAgent(agent: Agent): Promise<void> {
  const db = await getDb();
  await db.put("agents", agent);
}

export async function getAgent(id: string): Promise<Agent | undefined> {
  const db = await getDb();
  const agent = await db.get("agents", id);
  return agent ? normalizeAgent(agent) : undefined;
}

export async function listAgents(): Promise<Agent[]> {
  const db = await getDb();
  const all = await db.getAll("agents");
  return all.map(normalizeAgent);
}

export async function deleteAgent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("agents", id);
}

// ---------- Sessions ----------

export async function putSession(session: Session): Promise<void> {
  const db = await getDb();
  await db.put("sessions", cloneForDb(session));
}

export async function getSession(id: string): Promise<Session | undefined> {
  const db = await getDb();
  return db.get("sessions", id);
}

/** Все сессии, свежие сверху. */
export async function listSessions(): Promise<Session[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex("sessions", "by-updated");
  return all.reverse();
}

export async function listSessionsByAgent(agentId: string): Promise<Session[]> {
  const db = await getDb();
  return db.getAllFromIndex("sessions", "by-agent", agentId);
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["sessions", "messages"], "readwrite");
  await tx.objectStore("sessions").delete(id);
  const msgStore = tx.objectStore("messages");
  const keys = await msgStore.index("by-session").getAllKeys(id);
  for (const key of keys) {
    await msgStore.delete(key);
  }
  await tx.done;
  messagesChanged(id);
}

// ---------- Projects ----------

export async function putProject(project: Project): Promise<void> {
  const db = await getDb();
  await db.put("projects", cloneForDb(project));
}

export async function getProject(id: string): Promise<Project | undefined> {
  const db = await getDb();
  return db.get("projects", id);
}

/** Проекты, свежие сверху. */
export async function listProjects(): Promise<Project[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex("projects", "by-updated");
  return all.reverse();
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("projects", id);
}

// ---------- Артефакты проекта ----------

export async function putArtifact(artifact: Artifact): Promise<void> {
  const db = await getDb();
  await db.put("artifacts", cloneForDb(artifact));
}

export async function getArtifactRecord(id: string): Promise<Artifact | undefined> {
  const db = await getDb();
  return db.get("artifacts", id);
}

/** Артефакты проекта, свежие сверху. */
export async function listArtifactsByProject(projectId: string): Promise<Artifact[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex("artifacts", "by-project", projectId);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteArtifactRecord(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("artifacts", id);
}

/** Blob не проходит через JSON: кладём как есть, IndexedDB клонирует сам. */
export async function putArtifactBlob(record: ArtifactBlobRecord): Promise<void> {
  const db = await getDb();
  await db.put("artifactBlobs", record);
}

export async function getArtifactBlob(id: string): Promise<Blob | undefined> {
  const db = await getDb();
  const record = await db.get("artifactBlobs", id);
  return record?.blob;
}

export async function deleteArtifactBlob(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("artifactBlobs", id);
}

/** Удалить артефакты проекта вместе с содержимым. */
export async function deleteArtifactsByProject(projectId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["artifacts", "artifactBlobs"], "readwrite");
  const store = tx.objectStore("artifacts");
  const keys = await store.index("by-project").getAllKeys(projectId);
  for (const key of keys) {
    await store.delete(key);
    await tx.objectStore("artifactBlobs").delete(key);
  }
  await tx.done;
}

// ---------- Messages ----------

/** IndexedDB не клонирует реактивные прокси Vue: сначала снимаем их в простой объект. */
function cloneForDb<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type MessagesListener = (sessionId: string) => void;
const messagesListeners = new Set<MessagesListener>();

/**
 * Узнавать, в каком диалоге записали или удалили сообщения.
 *
 * Список диалогов держит историю в памяти и по этому сигналу перечитывает
 * только изменённые диалоги. Зовётся после записи. Возвращает отписку.
 */
export function onMessagesChanged(listener: MessagesListener): () => void {
  messagesListeners.add(listener);
  return () => messagesListeners.delete(listener);
}

function messagesChanged(sessionId: string): void {
  for (const listener of messagesListeners) listener(sessionId);
}

export async function putMessage(message: Message): Promise<void> {
  const db = await getDb();
  await db.put("messages", cloneForDb(message));
  messagesChanged(message.sessionId);
}

export async function listMessages(sessionId: string): Promise<Message[]> {
  const db = await getDb();
  return db.getAllFromIndex("messages", "by-session-created", IDBKeyRange.bound(
    [sessionId, -Infinity],
    [sessionId, Infinity],
  ));
}

/** Все сообщения базы — для подсчёта размеров и полного бэкапа. */
export async function listAllMessages(): Promise<Message[]> {
  const db = await getDb();
  return db.getAll("messages");
}

export async function deleteMessage(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("messages", "readwrite");
  const stored = await tx.store.get(id);
  await tx.store.delete(id);
  await tx.done;
  if (stored) messagesChanged(stored.sessionId);
}

export async function deleteMessagesBySession(sessionId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("messages", "readwrite");
  const store = tx.objectStore("messages");
  const keys = await store.index("by-session").getAllKeys(sessionId);
  for (const key of keys) {
    await store.delete(key);
  }
  await tx.done;
  messagesChanged(sessionId);
}

// ---------- Usage (счётчик вызовов агента за сутки) ----------

export async function getUsage(agentId: string): Promise<UsageRecord | undefined> {
  const db = await getDb();
  return db.get("usage", agentId);
}

export async function putUsage(record: UsageRecord): Promise<void> {
  const db = await getDb();
  await db.put("usage", record);
}

export async function deleteUsage(agentId: string): Promise<void> {
  const db = await getDb();
  await db.delete("usage", agentId);
}

// ---------- Servers (серверная часть Gena) ----------

export async function putServer(server: GenaServer): Promise<void> {
  const db = await getDb();
  await db.put("servers", cloneForDb(server));
}

export async function getServer(id: string): Promise<GenaServer | undefined> {
  const db = await getDb();
  return db.get("servers", id);
}

export async function listServers(): Promise<GenaServer[]> {
  const db = await getDb();
  const all = await db.getAll("servers");
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function deleteServer(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("servers", id);
}

// ---------- Комнаты, состав, ручные подписки ----------

export async function putRoom(room: Room): Promise<void> {
  const db = await getDb();
  await db.put("rooms", cloneForDb(room));
}

export async function getRoom(id: string): Promise<Room | undefined> {
  const db = await getDb();
  return db.get("rooms", id);
}

export async function listRoomsByPlace(placeId: string): Promise<Room[]> {
  const db = await getDb();
  return db.getAllFromIndex("rooms", "by-place", placeId);
}

export async function listRooms(): Promise<Room[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex("rooms", "by-updated");
  return all.reverse();
}

export async function deleteRoom(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("rooms", id);
}

export async function putMembership(membership: Membership): Promise<void> {
  const db = await getDb();
  await db.put("memberships", {
    ...cloneForDb(membership),
    scopeKey: membershipScopeKey(membership.scope, membership.scopeId),
  });
}

export async function listMemberships(scope: Membership["scope"], scopeId: string): Promise<Membership[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex("memberships", "by-scope", membershipScopeKey(scope, scopeId));
  return rows.map(({ scopeKey: _scopeKey, ...membership }) => membership);
}

export async function listAllMemberships(): Promise<Membership[]> {
  const db = await getDb();
  const rows = await db.getAll("memberships");
  return rows.map(({ scopeKey: _scopeKey, ...membership }) => membership);
}

export async function deleteMembership(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("memberships", id);
}

export async function putSubscription(subscription: ManualSubscription): Promise<void> {
  const db = await getDb();
  await db.put("subscriptions", cloneForDb(subscription));
}

export async function listSubscriptions(): Promise<ManualSubscription[]> {
  const db = await getDb();
  return db.getAll("subscriptions");
}

export async function deleteSubscription(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("subscriptions", id);
}

export async function putInvite(invite: Invite): Promise<void> {
  const db = await getDb();
  await db.put("invites", cloneForDb(invite));
}

export async function getInvite(id: string): Promise<Invite | undefined> {
  const db = await getDb();
  return db.get("invites", id);
}

export async function listInvitesByPlace(placeId: string): Promise<Invite[]> {
  const db = await getDb();
  return db.getAllFromIndex("invites", "by-place", placeId);
}

export async function listInvites(): Promise<Invite[]> {
  const db = await getDb();
  return db.getAll("invites");
}
