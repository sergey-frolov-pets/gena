/**
 * Свести сообщения комнаты людей с локальной лентой.
 *
 * Своя реплика уже лежит локально. Чужое сообщение добавляется с именем
 * автора. Модель этим путём не зовётся, маски не раскрываются.
 */

import type { Message } from "@/domain/message";
import type { ServerPersonMessage } from "@/lib/server/gena-server";

export interface PeopleSyncPlan {
  add: ServerPersonMessage[];
}

export function peopleMessagesToAdd(
  local: readonly Pick<Message, "remoteId" | "role" | "content">[],
  remote: readonly ServerPersonMessage[],
  ownAuthorIds: ReadonlySet<string>,
): ServerPersonMessage[] {
  const known = new Set(local.map((item) => item.remoteId).filter((id): id is string => Boolean(id)));
  const ownTexts = new Set(
    local.filter((item) => item.role === "user" && !item.remoteId).map((item) => item.content),
  );
  return remote.filter((item) => {
    if (known.has(item.id)) return false;
    if (ownAuthorIds.has(item.authorId) && ownTexts.has(item.content)) return false;
    return true;
  });
}
