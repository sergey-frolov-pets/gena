/**
 * Пометки строк списка: чат без ответа и ответ, который ещё не открывали.
 */
import { ref, type Ref } from "vue";
import {
  lastTurnMessage,
  readReplyMarks,
  replyMark,
  writeReplyMarks,
  type ReplyMark,
} from "@/domain/messenger/reply-mark";
import type { ShellPath } from "@/domain/messenger/nav";
import type { TranslateFn } from "@/i18n/types";
import { sessions } from "@/lib/app/store";
import { busySessionIds } from "@/lib/chat/busy-sessions";
import type { Message } from "@/storage/types";

export interface ReplyMarksDeps {
  path: Ref<ShellPath>;
  messagesOf: (sessionId: string) => Message[];
  t: TranslateFn;
}

export function useReplyMarks({ path, messagesOf, t }: ReplyMarksDeps) {
  const replyReads = ref<Record<string, number>>(readReplyMarks());

  function sessionIsBusy(sessionId: string | null | undefined): boolean {
    return Boolean(sessionId && busySessionIds.value.has(sessionId));
  }

  function seedReplyReads(): void {
    const next = { ...replyReads.value };
    let changed = false;
    for (const session of sessions.value) {
      if (next[session.id] != null) continue;
      const last = lastTurnMessage(messagesOf(session.id));
      next[session.id] = last?.createdAt ?? 0;
      changed = true;
    }
    if (!changed) return;
    replyReads.value = next;
    writeReplyMarks(next);
  }

  function markReplyRead(sessionId: string | null | undefined): void {
    if (!sessionId) return;
    const last = lastTurnMessage(messagesOf(sessionId));
    const at = Math.max(Date.now(), last?.createdAt ?? 0);
    if (replyReads.value[sessionId] === at) return;
    const next = { ...replyReads.value, [sessionId]: at };
    replyReads.value = next;
    writeReplyMarks(next);
  }

  function markOpenReplyRead(): void {
    if (path.value.level !== "room") return;
    markReplyRead(path.value.sessionId);
  }

  function replyKind(sessionId: string | null | undefined): ReplyMark | "" {
    if (!sessionId) return "";
    return replyMark(messagesOf(sessionId), sessionIsBusy(sessionId), replyReads.value[sessionId] ?? null) ?? "";
  }

  function replyStatus(sessionId: string | null | undefined): string {
    const mark = replyKind(sessionId);
    if (mark === "unanswered") return t("messenger.noReply");
    if (mark === "unread") return t("messenger.newReply");
    return "";
  }

  return {
    sessionIsBusy,
    seedReplyReads,
    markOpenReplyRead,
    replyKind,
    replyStatus,
  };
}
