/**
 * Защита на уровне подключения.
 *
 * У агента есть режим приватности (`privacy`):
 *   `tokens`  — диалоги всегда защищённые, снять защиту из чата нельзя;
 *   `trusted` — открытый текст разрешён: доверенность задаёт сам режим,
 *               отдельного списка хостов нет;
 *   `auto`    — открытый текст, но с автоподсказками перед отправкой (M3).
 *
 * Агенты, созданные до M2, режима не имеют: если стоял «только защищённый режим» —
 * работаем как `tokens`, иначе поведение не меняем (совместимость), но в UI
 * такой агент помечен как «не настроен» и просит выбрать режим.
 */

import { resolvePrivacyMode } from "@/domain/privacy/mode";
import type { PrivacyMode } from "@/storage/types";

export interface PrivacyAwareAgent {
  privacy?: PrivacyMode;
  tokenOnly?: boolean;
  address?: string;
}

/** Агент требует защищённый режим во всех своих диалогах. */
export function agentRequiresTokens(agent?: PrivacyAwareAgent | null): boolean {
  if (!agent) return false;
  // `tokens` — всегда; `trusted`/`auto`/старые записи доверены по выбору владельца.
  return resolvePrivacyMode(agent) === "tokens";
}

/** Почему защищённый режим нельзя выключить в этом диалоге. */
export type TokenModeLock = "agent" | "links" | null;

/**
 * Замок снятия защиты: подключение агента сильнее локальных связей —
 * если режим стоит, объясняем именно его, а не пары «значение — токен».
 */
export function tokenModeLockReason(
  linkedNames: readonly string[],
  agentLocked: boolean,
): TokenModeLock {
  if (agentLocked) return "agent";
  if (linkedNames.length > 0) return "links";
  return null;
}
