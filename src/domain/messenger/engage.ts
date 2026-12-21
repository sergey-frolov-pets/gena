/**
 * Кого можно вовлечь в комнату и когда агент упирается в потолок.
 *
 * Нет перечня — старый чат: можно звать агента этой сессии.
 * Пустой перечень — звать некого.
 * Потолок 0 или без поля лимит не ставит, как нынешний `callLimit`.
 */

import type { EngageEntry } from "./room";

export interface SpendCap {
  tokens?: number;
  money?: number;
  calls?: number;
}

export interface Spend {
  tokens: number;
  money: number;
  calls: number;
}

export function canEngage(
  engage: readonly EngageEntry[] | undefined,
  memberId: string,
  legacyAgentId?: string,
): boolean {
  if (!engage) {
    return legacyAgentId ? memberId === legacyAgentId : false;
  }
  return engage.some((entry) => entry.memberId === memberId);
}

function overCap(limit: number | undefined, spent: number): boolean {
  return typeof limit === "number" && limit > 0 && spent >= limit;
}

/** Агент останавливается, когда любой заданный потолок уже выбран. */
export function spendCapReached(cap: SpendCap, spent: Spend): boolean {
  return overCap(cap.tokens, spent.tokens) || overCap(cap.money, spent.money) || overCap(cap.calls, spent.calls);
}
