/**
 * Сводка бюджетов по всем подключениям.
 *
 * Карточку получает каждое подключение, у которого бывает счёт или лимит:
 * провайдер с ключом, шлюз GenaClaw, любой агент с дневным лимитом вызовов.
 * Если остатка нет, карточка говорит почему, а не пропадает.
 */

import type { Agent, PoolModel } from "@/domain/agent";
import { capabilitiesOfProtocol } from "@/domain/protocol";
import {
  fetchAccount,
  providerProfile,
  reportsBudget,
  type AccountSnapshot,
} from "@/domain/provider-account";
import { nextUtcMidnight, type Budget } from "@/domain/provider-budget";
import { modelUsageKey } from "@/lib/agent/model-fallback";
import { AgentClientError } from "@/infrastructure/transports/client-error";
import { fetchGatewayBudgets } from "@/infrastructure/transports/pico-budget";
import { getCallCount } from "@/storage/usage";

/** Почему в карточке нет остатка от провайдера. */
export type BudgetGap = "noApi" | "notLoaded" | "gatewayEmpty";

export interface BudgetCard {
  agentId: string;
  name: string;
  /** Адрес без пути: различает подключения с похожими именами. */
  host: string;
  budgets: Budget[];
  gap?: BudgetGap;
  snapshot?: AccountSnapshot;
  topUpUrl: string;
}

const isGateway = (agent: Agent): boolean => agent.protocol === "pico_ws";

const hasProviderKey = (agent: Agent): boolean =>
  capabilitiesOfProtocol(agent.protocol).balance && Boolean(agent.sealedKey) && Boolean(agent.address);

/** Есть ли у кого спросить остаток. */
export function canAskBudget(agent: Agent): boolean {
  if (isGateway(agent)) return Boolean(agent.address) && Boolean(agent.sealedKey);
  return hasProviderKey(agent) && reportsBudget(providerProfile(agent.address).kind);
}

/** Спросить провайдера или шлюз. Бросает ошибку, понятную `describeError`. */
export async function askBudget(agent: Agent, key: string): Promise<AccountSnapshot> {
  if (isGateway(agent)) {
    const { budgets, blocked, updatedAt } = await fetchGatewayBudgets(agent.address, key);
    return { agentId: agent.id, fetchedAt: updatedAt ?? Date.now(), budgets, blocked, expiresAt: "" };
  }
  try {
    return { agentId: agent.id, fetchedAt: Date.now(), ...(await fetchAccount(agent.address, key)) };
  } catch (error) {
    // `fetchAccount` сообщает HTTP-статус текстом ошибки.
    const status = error instanceof Error && /^\d{3}$/.test(error.message) ? Number(error.message) : undefined;
    throw status ? new AgentClientError("provider error", status) : error;
  }
}

/** Дневные лимиты вызовов, которые человек задал в Gena, с сегодняшним расходом. */
async function callBudgets(agent: Agent, now: number): Promise<Budget[]> {
  const limits: { usageKey: string; label?: string; limit: number }[] = [];
  if (agent.protocol === "model_pool") {
    for (const model of (agent.config as { models?: PoolModel[] } | undefined)?.models ?? []) {
      const id = String(model.id ?? "").trim();
      if (id) limits.push({ usageKey: modelUsageKey(agent.id, id), label: id, limit: Number(model.dailyLimit) || 0 });
    }
  } else {
    limits.push({ usageKey: agent.id, limit: agent.settings.callLimit });
  }
  return Promise.all(
    limits
      .filter((item) => item.limit > 0)
      .map(async ({ usageKey, label, limit }) => ({
        kind: "calls" as const,
        label,
        unit: "requests" as const,
        remaining: Math.max(0, limit - (await getCallCount(usageKey, now))),
        limit,
        period: "daily" as const,
        resetsAt: nextUtcMidnight(now),
      })),
  );
}

function gapOf(agent: Agent, snapshot: AccountSnapshot | undefined): BudgetGap | undefined {
  if (!isGateway(agent) && !hasProviderKey(agent)) return undefined;
  if (!canAskBudget(agent)) return "noApi";
  if (!snapshot) return "notLoaded";
  if (isGateway(agent) && snapshot.budgets.length === 0) return "gatewayEmpty";
  return undefined;
}

export async function listBudgetCards(
  agents: readonly Agent[],
  snapshots: Record<string, AccountSnapshot>,
  now: number = Date.now(),
): Promise<BudgetCard[]> {
  const cards = await Promise.all(
    agents.map(async (agent): Promise<BudgetCard | null> => {
      const calls = await callBudgets(agent, now);
      if (calls.length === 0 && !isGateway(agent) && !hasProviderKey(agent)) return null;
      const snapshot = snapshots[agent.id];
      let host = "";
      try {
        host = new URL(agent.address).host;
      } catch {
        // Адрес не задан или с опечаткой: карточка обойдётся именем.
      }
      return {
        agentId: agent.id,
        name: agent.name,
        host,
        budgets: [...(snapshot?.budgets ?? []), ...calls],
        gap: gapOf(agent, snapshot),
        snapshot,
        topUpUrl: isGateway(agent) ? "" : providerProfile(agent.address).topUpUrl,
      };
    }),
  );
  return cards.filter((card) => card !== null);
}
