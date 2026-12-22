/**
 * Короткая строка списка: последняя фраза диалога и время.
 * Мысли и вызовы инструментов в превью не попадают.
 * Текст берётся как сохранён: значения масок сюда не подставляются.
 */

import type { MessageKind } from "@/domain/message";

/** Сколько символов последней фразы показывать в строке. */
export const PREVIEW_LIMIT = 80;

export interface PreviewMessage {
  sessionId: string;
  content: string;
  createdAt: number;
  kind?: MessageKind;
}

/** Последняя видимая фраза диалога. Пустая строка, если текста нет. */
export function lastPreview(messages: readonly PreviewMessage[], sessionId: string): string {
  let latest: PreviewMessage | null = null;
  for (const message of messages) {
    if (message.sessionId !== sessionId) continue;
    if (message.kind === "thought" || message.kind === "tool_calls") continue;
    const text = message.content.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (!latest || message.createdAt >= latest.createdAt) latest = message;
  }
  if (!latest) return "";
  const text = latest.content.replace(/\s+/g, " ").trim();
  if (text.length <= PREVIEW_LIMIT) return text;
  return `${text.slice(0, PREVIEW_LIMIT).trimEnd()}…`;
}

/** Время строки: часы сегодня, иначе короткая дата. */
export function formatRowTime(updatedAt: number, now: number, locale: string): string {
  const date = new Date(updatedAt);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  }
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
}
