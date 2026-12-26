import { describe, expect, it } from "vitest";
import {
  budgetLevel,
  budgetPercent,
  deepSeekBudgets,
  gatewayBudgets,
  moonshotBudgets,
  nextUtcMidnight,
  openRouterBudgets,
} from "./provider-budget";

const NOW = Date.parse("2026-12-26T09:00:00Z");

describe("бюджеты OpenRouter", () => {
  it("берёт счёт, каждый слой лимитов и бесплатные запросы", () => {
    const budgets = openRouterBudgets(
      { data: { total_credits: 10, total_usage: 1.5 } },
      {
        data: {
          limit: 20,
          limit_remaining: 5,
          budgets: [
            { scope: "member", limit_usd: 50, remaining_usd: 17.5, reset_interval: "weekly", resets_at: "2026-12-28T00:00:00.000Z" },
            { scope: "key_limit", limit_usd: 20, remaining_usd: 5, reset_interval: null, resets_at: null },
            { scope: "что-то новое", limit_usd: 1, remaining_usd: 1 },
          ],
          free_model_daily_requests: { limit: 50, remaining: 38, used: 12 },
        },
      },
      NOW,
    );
    expect(budgets.map((item) => [item.kind, item.remaining, item.limit])).toEqual([
      ["balance", 8.5, undefined],
      ["member", 17.5, 50],
      ["key", 5, 20],
      ["other", 1, 1],
      ["freeRequests", 38, 50],
    ]);
    expect(budgets[1]).toMatchObject({ period: "weekly", resetsAt: Date.parse("2026-12-28T00:00:00Z") });
    expect(budgets[4].resetsAt).toBe(Date.parse("2026-12-27T00:00:00Z"));
  });

  it("лимит ключа без списка слоёв не теряется, а null не становится нулём", () => {
    expect(openRouterBudgets(null, { data: { limit: 50, limit_remaining: 20, limit_reset: "monthly" } })).toEqual([
      { kind: "key", unit: "money", currency: "USD", remaining: 20, limit: 50, period: "monthly" },
    ]);
    expect(openRouterBudgets(null, { data: { limit: null, limit_remaining: null } })).toEqual([]);
  });
});

describe("другие источники", () => {
  it("DeepSeek: каждая валюта и подаренная часть", () => {
    const budgets = deepSeekBudgets({
      balance_infos: [
        { currency: "USD", total_balance: "3.00", granted_balance: "1.00" },
        { currency: "CNY", total_balance: "12.50", granted_balance: "0.00" },
      ],
    });
    expect(budgets.map((item) => [item.kind, item.currency, item.remaining])).toEqual([
      ["balance", "USD", 3],
      ["granted", "USD", 1],
      ["balance", "CNY", 12.5],
    ]);
    expect(deepSeekBudgets({})).toEqual([]);
  });

  it("Moonshot: доступный остаток и ваучеры", () => {
    expect(moonshotBudgets({ data: { available_balance: 9.5, voucher_balance: 2, cash_balance: 7.5 } }, "CNY")).toEqual([
      { kind: "balance", unit: "money", currency: "CNY", remaining: 9.5 },
      { kind: "granted", unit: "money", currency: "CNY", remaining: 2 },
    ]);
  });

  it("шлюз: балансы провайдеров и модели на паузе, мусор пропускается", () => {
    expect(
      gatewayBudgets({
        providers: [{ provider: "moonshot", balance_usd: 0, low: true }, { provider: "x" }, null],
        blocked: [{ model: "a/b:free", blocked_until: 5 }, { model: "c" }],
        updated_at: 7,
      }),
    ).toEqual({
      budgets: [{ kind: "balance", label: "moonshot", unit: "money", currency: "USD", remaining: 0, low: true }],
      blocked: [{ model: "a/b:free", until: 5 }],
      updatedAt: 7,
    });
    expect(gatewayBudgets(undefined)).toEqual({ budgets: [], blocked: [], updatedAt: undefined });
  });
});

describe("уровень и доля", () => {
  const base = { kind: "key", unit: "money" } as const;
  it("ноль — пусто, малая доля — мало, без потолка полосы нет", () => {
    expect(budgetLevel({ ...base, remaining: 0, limit: 10 })).toBe("empty");
    expect(budgetLevel({ ...base, remaining: 1, limit: 10 })).toBe("low");
    expect(budgetLevel({ ...base, remaining: 5, low: true })).toBe("low");
    expect(budgetLevel({ ...base, remaining: 5 })).toBe("ok");
    expect(budgetPercent({ ...base, remaining: -3, limit: 10 })).toBe(0);
    expect(budgetPercent({ ...base, remaining: 5 })).toBeNull();
    expect(nextUtcMidnight(NOW)).toBe(Date.parse("2026-12-27T00:00:00Z"));
  });
});
