/**
 * Сквозной поиск по локальным диалогам.
 *
 * Ищет в названии и в сохранённом тексте сообщения. Значения масок
 * не подставляются: в индекс попадает тот текст, который уже лежит
 * в сообщении. Мысли и вызовы инструментов не ищутся.
 */

import type { SessionPlace } from "./place";
import { placeOfSession } from "./place";
import type { RoomRef } from "./room";
import { roomOfSession } from "./room";

/** Сколько символов оставлять вокруг найденной фразы. */
export const SEARCH_SNIPPET_RADIUS = 40;

/** Больше совпадений за один запрос не отдаём. */
export const SEARCH_HIT_LIMIT = 50;

/** Пауза перед серверным поиском, чтобы не слать запрос на каждую букву. */
export const SEARCH_SERVER_DEBOUNCE_MS = 250;

/** Сколько раз ждать появления найденного сообщения в ленте. */
export const SEARCH_FOCUS_RETRY_LIMIT = 20;

/** Пауза между попытками подсветить найденное сообщение. */
export const SEARCH_FOCUS_RETRY_MS = 100;

export interface SearchSession {
  id: string;
  title: string;
  projectId?: string;
  serverId?: string;
  serverRef?: string;
  updatedAt: number;
}

export interface SearchMessage {
  id: string;
  sessionId: string;
  content: string;
  kind?: "text" | "thought" | "tool_calls";
}

export interface SearchHit {
  sessionId: string;
  messageId: string | null;
  place: SessionPlace;
  room: RoomRef;
  snippet: string;
  updatedAt: number;
  /** Сервер места, если совпадение пришло с сервера и локальной копии ещё нет. */
  placeId?: string;
  remoteSessionId?: string;
  remoteMessageId?: string;
  peopleRoomId?: string;
}

function normalize(text: string): string {
  return text.trim().toLowerCase();
}

function snippetAround(text: string, query: string): string {
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return text.slice(0, SEARCH_SNIPPET_RADIUS * 2);
  const start = Math.max(0, at - SEARCH_SNIPPET_RADIUS);
  const end = Math.min(text.length, at + query.length + SEARCH_SNIPPET_RADIUS);
  const body = text.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
}

function searchable(message: SearchMessage): boolean {
  return message.kind !== "thought" && message.kind !== "tool_calls" && message.content.trim().length > 0;
}

/**
 * Найти диалоги и сообщения.
 * Пустой запрос ничего не возвращает: это не список «всех диалогов».
 */
export function searchLocal(
  sessions: readonly SearchSession[],
  messages: readonly SearchMessage[],
  query: string,
  limit = SEARCH_HIT_LIMIT,
): SearchHit[] {
  const needle = normalize(query);
  if (!needle || limit <= 0) return [];

  const byId = new Map(sessions.map((session) => [session.id, session]));
  const hits: SearchHit[] = [];

  for (const session of sessions) {
    if (!normalize(session.title).includes(needle)) continue;
    hits.push({
      sessionId: session.id,
      messageId: null,
      place: placeOfSession(session),
      room: roomOfSession(session),
      snippet: session.title,
      updatedAt: session.updatedAt,
    });
  }

  for (const message of messages) {
    if (!searchable(message)) continue;
    const session = byId.get(message.sessionId);
    if (!session) continue;
    if (!normalize(message.content).includes(needle)) continue;
    hits.push({
      sessionId: session.id,
      messageId: message.id,
      place: placeOfSession(session),
      room: roomOfSession(session),
      snippet: snippetAround(message.content, needle),
      updatedAt: session.updatedAt,
    });
  }

  hits.sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId));
  return hits.slice(0, limit);
}
