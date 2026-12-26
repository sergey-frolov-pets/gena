import { afterEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@/domain/agent";
import { closeDb } from "@/storage/db";
import { recordCall } from "@/storage/usage";
import { askBudget, listBudgetCards } from "./provider-budgets";

const NOW = Date.parse("2026-12-26T09:00:00Z");

function agent(id: string, more: Partial<Agent>): Agent {
  return {
    id,
    name: id,
    address: "https://openrouter.ai/api/v1",
    sealedKey: "enc:v1:x",
    protocol: "openai",
    settings: { contextSize: 20, callLimit: 0, llmModel: "" },
    createdAt: 0,
    updatedAt: 0,
    ...more,
  };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeDb();
});

describe("сводка бюджетов", () => {
  it("показывает каждое подключение и причину, если остатка нет", async () => {
    const cards = await listBudgetCards(
      [
        agent("router", {}),
        agent("openai", { address: "https://api.openai.com/v1" }),
        agent("gateway", { protocol: "pico_ws", address: "wss://gw.example" }),
        agent("mix", { protocol: "model_mix", address: "", sealedKey: "" }),
        agent("local", { address: "http://localhost:1234/v1", sealedKey: "" }),
      ],
      { gateway: { agentId: "gateway", fetchedAt: 1, budgets: [], expiresAt: "" } },
      NOW,
    );
    expect(cards.map((card) => [card.agentId, card.gap])).toEqual([
      ["router", "notLoaded"],
      ["openai", "noApi"],
      ["gateway", "gatewayEmpty"],
    ]);
  });

  it("дневные лимиты Gena считают сегодняшние вызовы каждой модели пула", async () => {
    await recordCall("pool\u0000m1", NOW);
    await recordCall("pool\u0000m1", NOW);
    const [card] = await listBudgetCards(
      [agent("pool", { protocol: "model_pool", config: { models: [{ id: "m1", dailyLimit: 5 }, { id: "m2" }] } })],
      {},
      NOW,
    );
    expect(card.budgets).toMatchObject([{ kind: "calls", label: "m1", remaining: 3, limit: 5 }]);
  });

  it("OpenRouter без права на счёт отдаёт лимиты, а неверный ключ — ошибку со статусом", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/credits")
        ? new Response("{}", { status: 403 })
        : new Response(JSON.stringify({ data: { limit: 10, limit_remaining: 4, usage_daily: 1, usage_monthly: 6 } })),
    );
    const snapshot = await askBudget(agent("router", {}), "k");
    expect(snapshot).toMatchObject({ balanceHidden: true, spent: { day: 1, month: 6 } });
    expect(snapshot.budgets).toMatchObject([{ kind: "key", remaining: 4, limit: 10 }]);

    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    await expect(askBudget(agent("router", {}), "k")).rejects.toMatchObject({ status: 401 });
  });
});
