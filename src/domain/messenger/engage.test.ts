import { describe, expect, it } from "vitest";
import { canEngage, spendCapReached } from "./engage";

describe("canEngage", () => {
  it("без перечня старый чат зовёт только агента сессии", () => {
    expect(canEngage(undefined, "a1", "a1")).toBe(true);
    expect(canEngage(undefined, "a2", "a1")).toBe(false);
  });

  it("перечень пускает только записанных", () => {
    const engage = [{ memberId: "model-1", limitTokens: 1000 }];
    expect(canEngage(engage, "model-1")).toBe(true);
    expect(canEngage(engage, "model-2")).toBe(false);
    expect(canEngage([], "model-1")).toBe(false);
  });
});

describe("spendCapReached", () => {
  it("нулевой потолок не останавливает, выбранный — останавливает", () => {
    expect(spendCapReached({ calls: 0, tokens: 0 }, { calls: 9, tokens: 9, money: 9 })).toBe(false);
    expect(spendCapReached({ tokens: 100 }, { calls: 0, tokens: 100, money: 0 })).toBe(true);
    expect(spendCapReached({ money: 5 }, { calls: 0, tokens: 0, money: 4 })).toBe(false);
  });
});
