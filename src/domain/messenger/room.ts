/**
 * Комната: быстрый вопрос, чат, проект или канал.
 *
 * Старая сессия комнату не хранит. Проектная сессия попадает в комнату
 * проекта, остальные — в чат этой сессии. Быстрый вопрос появляется только
 * у записи, которую создали как быстрый вопрос: по пустому названию его
 * не угадываем.
 */

export type RoomKind = "quick" | "chat" | "project" | "channel";

export interface EngageEntry {
  memberId: string;
  /** Потолок токенов. Нет поля или 0 — без отдельного потолка. */
  limitTokens?: number;
  /** Потолок денег. Нет поля или 0 — без отдельного потолка. */
  limitMoney?: number;
}

export interface Room {
  id: string;
  placeId: string;
  kind: RoomKind;
  title: string;
  pinned?: boolean;
  projectId?: string;
  sessionId?: string;
  /** Нет поля — старый чат: звать можно агента сессии. Пустой список — никого. */
  engage?: EngageEntry[];
  /** Потолок комнаты. Нет поля или 0 — без отдельного потолка. */
  capTokens?: number;
  capMoney?: number;
  capCalls?: number;
  /** Роли этого канала и кто их исполняет. */
  channelRoles?: { roleId: string; roleName: string; memberIds: string[] }[];
  /** Человек передал роль своей модели или агенту и остаётся в роли. */
  roleDelegates?: { personId: string; roleId: string; memberId: string }[];
  workflowText?: string;
  workflowMermaid?: string;
  workflowPrompt?: string;
  /** JSON очереди ролей: `{ "order": ["role-id"] }`. */
  workflowScript?: string;
  workflowTrial?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomRef {
  id: string;
  kind: RoomKind;
  projectId: string | null;
  sessionId: string | null;
}

const PROJECT_ROOM_PREFIX = "project:";
const CHAT_ROOM_PREFIX = "chat:";

export function projectRoomId(projectId: string): string {
  return `${PROJECT_ROOM_PREFIX}${projectId}`;
}

export function chatRoomId(sessionId: string): string {
  return `${CHAT_ROOM_PREFIX}${sessionId}`;
}

/**
 * Комната старой сессии.
 * `stored` перекрывает вывод, если комнату уже сохранили явно.
 */
export function roomOfSession(
  session: { id: string; projectId?: string },
  stored?: Pick<Room, "id" | "kind" | "projectId" | "sessionId">,
): RoomRef {
  if (stored) {
    return {
      id: stored.id,
      kind: stored.kind,
      projectId: stored.projectId ?? null,
      sessionId: stored.sessionId ?? null,
    };
  }
  const projectId = session.projectId?.trim() ?? "";
  if (projectId) {
    return {
      id: projectRoomId(projectId),
      kind: "project",
      projectId,
      sessionId: session.id,
    };
  }
  return {
    id: chatRoomId(session.id),
    kind: "chat",
    projectId: null,
    sessionId: session.id,
  };
}
