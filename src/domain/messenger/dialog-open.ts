/**
 * Контракт открытия нынешнего диалога.
 *
 * Чат по-прежнему открывает сессию по агенту. Эта запись только фиксирует,
 * какие поля сессии нужны оболочке: место, комната, проект, пин, маски и
 * гостевой режим. Поведение экрана от неё не зависит.
 */

import type { SessionPlace } from "./place";
import { placeOfSession } from "./place";
import type { RoomKind, RoomRef } from "./room";
import { roomOfSession } from "./room";

export interface DialogOpenSource {
  id: string;
  agentId: string;
  projectId?: string;
  serverId?: string;
  serverRef?: string;
  pinned?: boolean;
  tokenMode?: boolean;
  continuation?: "all" | "view";
}

export interface DialogOpenContract {
  sessionId: string;
  agentId: string;
  place: SessionPlace;
  room: RoomRef;
  roomKind: RoomKind;
  projectId: string | null;
  pinned: boolean;
  tokenMode: boolean;
  continuation: "all" | "view" | null;
}

/** Собрать контракт открытия из старой или новой сессии. */
export function dialogOpenContract(session: DialogOpenSource): DialogOpenContract {
  const room = roomOfSession(session);
  return {
    sessionId: session.id,
    agentId: session.agentId,
    place: placeOfSession(session),
    room,
    roomKind: room.kind,
    projectId: room.projectId,
    pinned: session.pinned === true,
    tokenMode: session.tokenMode === true,
    continuation: session.continuation ?? null,
  };
}
