import { describe, expect, it } from "vitest";

import { setSelectedIds, toggleSelectedId, tokenMoveInput } from "./bulk";
import type { TokenEntry } from "./registry";

function entry(partial: Partial<TokenEntry> & Pick<TokenEntry, "id" | "name" | "value">): TokenEntry {
  return {
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

describe("tokenMoveInput", () => {
  it("в общую коллекцию сбрасывает sessionId", () => {
    const input = tokenMoveInput(
      entry({
        id: "t1",
        name: "имя1",
        value: "Сергей",
        sessionId: "s1",
        shared: false,
        variants: ["Сергея"],
      }),
      { kind: "shared" },
    );
    expect(input).toMatchObject({
      id: "t1",
      shared: true,
      sessionId: "",
      variants: ["Сергея"],
    });
  });

  it("в другой диалог снимает shared", () => {
    const input = tokenMoveInput(
      entry({ id: "t1", name: "имя1", value: "Сергей", shared: true }),
      { kind: "session", sessionId: "s2" },
    );
    expect(input).toMatchObject({ shared: false, sessionId: "s2" });
  });
});

describe("toggleSelectedId / setSelectedIds", () => {
  it("переключает один id", () => {
    const one = toggleSelectedId(new Set(), "a");
    expect([...one]).toEqual(["a"]);
    expect([...toggleSelectedId(one, "a")]).toEqual([]);
  });

  it("выбирает и снимает пачку", () => {
    const all = setSelectedIds(new Set(["x"]), ["a", "b"]);
    expect(all.has("a")).toBe(true);
    expect(all.has("b")).toBe(true);
    expect(all.has("x")).toBe(true);
    const cleared = setSelectedIds(all, ["a", "b"], false);
    expect([...cleared]).toEqual(["x"]);
  });
});
