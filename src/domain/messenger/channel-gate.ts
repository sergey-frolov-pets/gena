/**
 * Можно ли позвать модель в канал и не выбран ли потолок.
 *
 * Перечень пустой — звать некого. Потолок 0 не останавливает.
 * Дневной `callLimit` агента входит в потолок вызовов вместе с потолком комнаты.
 */

import { ratesPerMillion, tokensFromUsage } from "@/domain/session-cost";
import { canEngage, spendCapReached, type Spend, type SpendCap } from "./engage";
import type { EngageEntry, Room } from "./room";

export interface SpendMessage {
  role: string;
  usage?: unknown;
  model?: string;
  responderId?: string;
}

export interface ChannelSpend {
  room: Spend;
  byMember: Record<string, Spend>;
  /** Есть ход с токенами, но без известной цены. */
  moneyUnknown: boolean;
}

export type ChannelBlock = "engage" | "cap" | null;

function emptySpend(): Spend {
  return { tokens: 0, money: 0, calls: 0 };
}

function addSpend(target: Spend, tokens: number, money: number): void {
  target.tokens += tokens;
  target.money += money;
  target.calls += 1;
}

/** Расход канала по ответам. Ход без usage считается вызовом без токенов. */
export function channelSpend(
  messages: readonly SpendMessage[],
  prices: Record<string, string>,
  fallbackModel = "",
): ChannelSpend {
  const room = emptySpend();
  const byMember: Record<string, Spend> = {};
  let moneyUnknown = false;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const tokens = tokensFromUsage(message.usage);
    const tokenCount = tokens ? tokens.prompt + tokens.completion : 0;
    let money = 0;
    if (tokens) {
      const model = (message.model || fallbackModel).trim();
      const rates = ratesPerMillion(prices[model] ?? "");
      if (!rates) moneyUnknown = true;
      else money = (tokens.prompt * rates.input + tokens.completion * rates.output) / 1_000_000;
    }
    addSpend(room, tokenCount, money);
    const memberId = message.responderId?.trim();
    if (memberId) {
      byMember[memberId] ??= emptySpend();
      addSpend(byMember[memberId], tokenCount, money);
    }
  }
  return { room, byMember, moneyUnknown };
}

function positive(limit: number | undefined): number | undefined {
  return typeof limit === "number" && limit > 0 ? limit : undefined;
}

/** Самый строгий из заданных положительных потолков. */
export function tightestCap(...limits: Array<number | undefined>): number | undefined {
  const set = limits.map(positive).filter((limit): limit is number => limit !== undefined);
  if (set.length === 0) return undefined;
  return Math.min(...set);
}

export function roomCapOf(room: Pick<Room, "capTokens" | "capMoney" | "capCalls">): SpendCap {
  return {
    tokens: positive(room.capTokens),
    money: positive(room.capMoney),
    calls: positive(room.capCalls),
  };
}

export function memberCapOf(entry: EngageEntry | undefined, callLimit: number): SpendCap {
  return {
    tokens: positive(entry?.limitTokens),
    money: positive(entry?.limitMoney),
    calls: positive(callLimit),
  };
}

/** Почему канал не должен звать эту модель. */
export function channelBlock(input: {
  engage: readonly EngageEntry[] | undefined;
  agentId: string;
  roomCap: SpendCap;
  memberCap: SpendCap;
  spentRoom: Spend;
  spentMember: Spend;
  moneyUnknown: boolean;
}): ChannelBlock {
  if (!canEngage(input.engage, input.agentId)) return "engage";
  const roomMoney = positive(input.roomCap.money);
  const memberMoney = positive(input.memberCap.money);
  if (input.moneyUnknown && (roomMoney || memberMoney)) return "cap";
  if (spendCapReached(input.roomCap, input.spentRoom)) return "cap";
  if (spendCapReached(input.memberCap, input.spentMember)) return "cap";
  return null;
}
