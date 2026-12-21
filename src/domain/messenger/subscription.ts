/**
 * Ручная строка подписки: остаток и срок, которые сервис сам не отдал.
 *
 * После ввода остаток уменьшается на расход, учтённый с момента записи.
 * Ниже нуля не уходит. API-строки сюда не пишутся: их читает нынешний баланс.
 */

export type SubscriptionKind = "provider" | "vps";

export interface ManualSubscription {
  id: string;
  kind: SubscriptionKind;
  title: string;
  unit: "money" | "tokens" | "days";
  currency?: string;
  /** Остаток в момент ручного ввода. */
  baselineRemaining: number;
  baselineAt: number;
  expiresAt?: number;
  updatedAt: number;
}

/** Остаток после расхода с момента ручного ввода. */
export function remainingAfterSpend(subscription: ManualSubscription, spentSinceBaseline: number): number {
  const spent = Number.isFinite(spentSinceBaseline) ? Math.max(0, spentSinceBaseline) : 0;
  const baseline = Number.isFinite(subscription.baselineRemaining)
    ? Math.max(0, subscription.baselineRemaining)
    : 0;
  return Math.max(0, baseline - spent);
}
