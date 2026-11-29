/**
 * История, которую видит агент.
 *
 * Служебные записи и вложения в контекст модели не идут — только системный
 * фильтр и защита токенов. Правило было скопировано в трёх местах `ChatView`,
 * теперь оно одно.
 */

import { historyForAgent } from "@/lib/tokens/outgoing";
import type { Message } from "@/storage/types";

/** Записи, которые имеет смысл отправлять модели: без `system` и вложений. */
export function visibleHistory(list: readonly Message[]): Message[] {
  return list.filter(
    (message) => message.role !== "system" && (message.kind === undefined || message.kind === "text"),
  );
}

/** История с уже подставленными значениями токенов. */
export function historyFor(list: readonly Message[]): Message[] {
  return historyForAgent(visibleHistory(list));
}
