/**
 * Пересчёт ручного остатка по фактическим вызовам.
 *
 * Считаются только ответы с usage после момента ручного ввода.
 * Ход без известной цены в денежный остаток не входит.
 * Ключи и значения масок сюда не попадают: считаются токены и тариф.
 */

import { ratesPerMillion, tokensFromUsage } from "@/domain/session-cost";
import { remainingAfterSpend, type ManualSubscription } from "@/domain/messenger/subscription";
import { listAllMessages, listSubscriptions } from "@/storage/db";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SpendMessage {
  role: string;
  createdAt: number;
  model?: string;
  usage?: unknown;
}

/** Расход после ручного ввода в единице этой строки. */
export function spentSinceBaseline(
  subscription: ManualSubscription,
  messages: readonly SpendMessage[],
  prices: Record<string, string>,
  now: number = Date.now(),
): number {
  // Дни уходят сами, без вызовов.
  if (subscription.unit === "days") {
    return Math.max(0, Math.floor((now - subscription.baselineAt) / DAY_MS));
  }
  // Цены моделей в долларах: из рублей и евро их не вычесть.
  if (subscription.unit === "money" && subscription.currency && subscription.currency !== "USD") return 0;
  let spent = 0;
  for (const message of messages) {
    if (message.role !== "assistant" || message.createdAt < subscription.baselineAt) continue;
    const tokens = tokensFromUsage(message.usage);
    if (!tokens) continue;
    if (subscription.unit === "tokens") {
      spent += tokens.prompt + tokens.completion;
      continue;
    }
    const rates = ratesPerMillion(prices[message.model?.trim() ?? ""] ?? "");
    if (!rates) continue;
    spent += (tokens.prompt * rates.input + tokens.completion * rates.output) / 1_000_000;
  }
  return spent;
}

/** Остаток ручной строки после учтённого расхода. Запись в базе не переписывается. */
export function remainingOf(
  subscription: ManualSubscription,
  messages: readonly SpendMessage[],
  prices: Record<string, string>,
  now: number = Date.now(),
): number {
  return remainingAfterSpend(subscription, spentSinceBaseline(subscription, messages, prices, now));
}

/** Ручные строки с остатком после расхода. Переживают перезагрузку базы. */
export async function listSubscriptionRemainders(
  prices: Record<string, string>,
): Promise<Array<ManualSubscription & { remaining: number }>> {
  const [rows, messages] = await Promise.all([listSubscriptions(), listAllMessages()]);
  return rows.map((row) => ({
    ...row,
    remaining: remainingOf(row, messages, prices),
  }));
}
