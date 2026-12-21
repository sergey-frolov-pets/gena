import { describe, expect, it } from "vitest";
import { remainingAfterSpend, type ManualSubscription } from "./subscription";

const vps: ManualSubscription = {
  id: "vps-1",
  kind: "vps",
  title: "VPS",
  unit: "money",
  currency: "USD",
  baselineRemaining: 12,
  baselineAt: 1,
  updatedAt: 1,
};

describe("remainingAfterSpend", () => {
  it("уменьшает ручной остаток на расход и не уходит ниже нуля", () => {
    expect(remainingAfterSpend(vps, 2.5)).toBe(9.5);
    expect(remainingAfterSpend(vps, 40)).toBe(0);
  });

  it("отрицательный расход остаток не увеличивает", () => {
    expect(remainingAfterSpend(vps, -3)).toBe(12);
  });
});
