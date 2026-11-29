import { describe, expect, it } from "vitest";

import type { TokenEntry } from "@/lib/tokens/registry";

import { autoTokenIdsOfSession, gcAutoTokens } from "@/domain/privacy/gc";

let seq = 0;

function entry(partial: Partial<TokenEntry> & { name: string }): TokenEntry {
  seq += 1;
  return {
    id: partial.id ?? `id-${seq}`,
    name: partial.name,
    value: partial.value ?? "1 200 ₽",
    sessionId: partial.sessionId,
    source: partial.source ?? "auto",
    type: partial.type ?? "amount",
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("уборка авто-токенов", () => {
  it("токен из истории не удаляется", () => {
    const entries = [entry({ name: "сумма", sessionId: "s1" })];
    expect(gcAutoTokens(entries, "s1", ["отправил ⟦сумма⟧ вчера", ""])).toEqual([]);
  });

  it("токен из черновика не удаляется", () => {
    const entries = [entry({ name: "сумма", sessionId: "s1" })];
    expect(gcAutoTokens(entries, "s1", ["", "ещё ⟦сумма⟧"])).toEqual([]);
  });

  it("токен, которого нигде нет, уходит", () => {
    const entries = [entry({ id: "a", name: "сумма", sessionId: "s1" })];
    expect(gcAutoTokens(entries, "s1", ["переписал иначе", ""])).toEqual(["a"]);
  });

  it("чужая сессия не трогается", () => {
    const entries = [entry({ id: "b", name: "сумма", sessionId: "s2" })];
    expect(gcAutoTokens(entries, "s1", [""])).toEqual([]);
  });

  it("ручные записи не убираются никогда", () => {
    const entries = [entry({ id: "c", name: "сумма", sessionId: "s1", source: "user" })];
    expect(gcAutoTokens(entries, "s1", [""])).toEqual([]);
  });

  it("частичное совпадение имени не считается использованием", () => {
    const entries = [entry({ id: "d", name: "сумма", sessionId: "s1" })];
    expect(gcAutoTokens(entries, "s1", ["текст с ⟦сумма2⟧ внутри"])).toEqual(["d"]);
  });

  it("удаление диалога забирает все его авто-записи, даже из истории", () => {
    const entries = [
      entry({ id: "e1", name: "сумма", sessionId: "s1" }),
      entry({ id: "e2", name: "карта", sessionId: "s1" }),
      entry({ id: "e3", name: "сумма", sessionId: "s2" }),
      entry({ id: "e4", name: "ручная", sessionId: "s1", source: "user" }),
    ];
    expect(autoTokenIdsOfSession(entries, "s1")).toEqual(["e1", "e2"]);
  });

  it("новый диалог без id — только записи без сессии", () => {
    const entries = [
      entry({ id: "f1", name: "сумма" }),
      entry({ id: "f2", name: "сумма", sessionId: "s1" }),
    ];
    expect(autoTokenIdsOfSession(entries, null)).toEqual(["f1"]);
  });
});
