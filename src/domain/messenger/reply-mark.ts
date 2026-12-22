/**
 * Пометка строки списка: ответ не пришёл или пришёл и ещё не открыт.
 *
 * Пока модель отвечает, пометки нет — строка только мигает значком.
 * Мысли и вызовы инструментов ответом не считаются.
 */

export type ReplyMark = "unanswered" | "unread";

export interface ReplyMarkMessage {
  role: string;
  kind?: string;
  createdAt: number;
}

const READ_KEY = "gena.chat.read";

/** Последняя реплика хода: текст человека или текст ответа. */
export function lastTurnMessage(messages: readonly ReplyMarkMessage[]): ReplyMarkMessage | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.kind === "thought" || message.kind === "tool_calls") continue;
    return message;
  }
  return null;
}

/** Выключенные кнопки пропускают любую строку. Включённые оставляют свою пометку. */
export function matchesReplyFilter(
  mark: ReplyMark | null,
  unanswered: boolean,
  unread: boolean,
): boolean {
  if (!unanswered && !unread) return true;
  if (mark === "unanswered") return unanswered;
  if (mark === "unread") return unread;
  return false;
}

export function replyMark(
  messages: readonly ReplyMarkMessage[],
  busy: boolean,
  readAt: number | null,
): ReplyMark | null {
  if (busy) return null;
  const last = lastTurnMessage(messages);
  if (!last) return null;
  if (last.role === "user") return "unanswered";
  if (last.role === "assistant" && readAt != null && last.createdAt > readAt) return "unread";
  return null;
}

export function readReplyMarks(storage: Pick<Storage, "getItem"> = localStorage): Record<string, number> {
  try {
    const raw = storage.getItem(READ_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const marks: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) marks[id] = value;
    }
    return marks;
  } catch {
    return {};
  }
}

export function writeReplyMarks(
  marks: Record<string, number>,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    storage.setItem(READ_KEY, JSON.stringify(marks));
  } catch {
    // Приватный режим — пометки живут только до перезагрузки.
  }
}
