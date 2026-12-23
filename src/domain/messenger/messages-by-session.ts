/**
 * Сообщения списка: один проход по всей истории, дальше строка берёт свою пачку.
 *
 * Список чатов спрашивает последнюю реплику у каждой строки. Если каждая строка
 * заново перебирает все сообщения, телефон на длинной истории перестаёт
 * отвечать на тап.
 */

import type { Message } from "@/domain/message";

const EMPTY: Message[] = [];

export function groupMessagesBySession(messages: readonly Message[]): Map<string, Message[]> {
  const grouped = new Map<string, Message[]>();
  for (const message of messages) {
    const list = grouped.get(message.sessionId);
    if (list) list.push(message);
    else grouped.set(message.sessionId, [message]);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  return grouped;
}

export function messagesOfSession(grouped: Map<string, Message[]>, sessionId: string): Message[] {
  return grouped.get(sessionId) ?? EMPTY;
}
