/**
 * Что оболочка комнаты показывает кроме ленты.
 *
 * Быстрый вопрос, чат и канал остаются лентой и композером.
 * Панели проекта открываются только у комнаты проекта.
 */

import type { RoomKind } from "./room";

export type RoomTab = "chat" | "artifacts" | "files";

const CHAT_ONLY: RoomTab[] = ["chat"];
const PROJECT_TABS: RoomTab[] = ["chat", "artifacts", "files"];

const AGENT_FILE_TABS: RoomTab[] = ["chat", "files"];

/** Вкладки комнаты. Git и RAG сюда не входят: их ещё нечем открыть. */
export function tabsForRoom(kind: RoomKind | null, workspace = false): RoomTab[] {
  if (kind === "project") return PROJECT_TABS;
  if (workspace && (kind === "chat" || kind === "quick")) return AGENT_FILE_TABS;
  return CHAT_ONLY;
}

/** Панели проекта видны только в комнате проекта. */
export function showsProjectPanels(kind: RoomKind | null): boolean {
  return kind === "project";
}
