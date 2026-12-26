import { afterEach, describe, expect, it } from "vitest";
import { closeDb, putMessage, putSubscription } from "@/storage/db";
import { listSubscriptionRemainders, remainingOf } from "./subscription-spend";
import type { ManualSubscription } from "@/domain/messenger/subscription";

const DB_NAME = "gena";
const prices = { "demo-model": "$1.00 / $1.00 per 1M" };

const vps: ManualSubscription = {
  id: "vps-1",
  kind: "vps",
  title: "VPS",
  unit: "money",
  currency: "USD",
  baselineRemaining: 12,
  baselineAt: 100,
  updatedAt: 100,
};

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("ручной остаток подписки", () => {
  it("уменьшается на расход после ручного ввода и переживает повторное чтение", async () => {
    await putSubscription(vps);
    await putMessage({
      id: "old",
      sessionId: "s1",
      role: "assistant",
      content: "раньше",
      createdAt: 50,
      model: "demo-model",
      usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
    });
    await putMessage({
      id: "new",
      sessionId: "s1",
      role: "assistant",
      content: "после ввода",
      createdAt: 150,
      model: "demo-model",
      usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 },
    });

    expect(remainingOf(vps, [
      { role: "assistant", createdAt: 50, model: "demo-model", usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } },
      { role: "assistant", createdAt: 150, model: "demo-model", usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } },
    ], prices)).toBe(10);

    await closeDb();
    const rows = await listSubscriptionRemainders(prices);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.baselineRemaining).toBe(12);
    expect(rows[0]?.remaining).toBe(10);
  });

  it("дни убывают сами, а рубли долларовым расходом не трогаются", () => {
    const day = 24 * 60 * 60 * 1000;
    const days = { ...vps, unit: "days" as const, baselineRemaining: 30, baselineAt: 0 };
    expect(remainingOf(days, [], prices, 3 * day + 1)).toBe(27);
    expect(remainingOf(days, [], prices, 90 * day)).toBe(0);

    const spend = [
      { role: "assistant", createdAt: 150, model: "demo-model", usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } },
    ];
    expect(remainingOf({ ...vps, currency: "RUB" }, spend, prices)).toBe(12);
    expect(remainingOf(vps, spend, prices)).toBe(11);
  });
});
