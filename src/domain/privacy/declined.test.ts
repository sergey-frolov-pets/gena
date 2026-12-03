import { describe, expect, it } from "vitest";

import type { TextStore } from "@/domain/turn/draft";

import type { Finding } from "@/domain/privacy/detect";
import {
  DECLINED_LIMIT,
  formHash,
  indexFormHash,
  keepDeclinedAway,
  parseDeclined,
  readDeclinedSet,
  serializeDeclined,
  valueHash,
  writeDeclinedSet,
} from "@/domain/privacy/declined";

function finding(type: Finding["type"], value: string): Finding {
  return { start: 0, end: value.length, type, value, confidence: 0.8 };
}

function store(initial: Record<string, string> = {}): TextStore {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("отказ: хеш значения", () => {
  it("одинаковые суммы в разной записи дают один хеш", async () => {
    expect(await valueHash("1 200 ₽")).toBe(await valueHash("1200₽"));
  });

  it("разные значения не совпадают", async () => {
    expect(await valueHash("1 200 ₽")).not.toBe(await valueHash("900 ₽"));
  });

  it("самого значения в хеше нет", async () => {
    const hash = await valueHash("4111 1111 1111 1111");
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(hash).not.toContain("4111");
  });

  it("пустое значение не даёт хеша", async () => {
    expect(await valueHash("   ")).toBe("");
  });
});

describe("отказ: хранение", () => {
  it("мусор вместо JSON читается как пустой набор", () => {
    expect(parseDeclined("{не json").size).toBe(0);
    expect(parseDeclined("42").size).toBe(0);
    expect(parseDeclined(null).size).toBe(0);
  });

  it("набор переживает запись и чтение", () => {
    const set = new Set(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]);
    const parsed = parseDeclined(serializeDeclined(set));
    expect([...parsed]).toEqual([...set]);
  });

  it("старые отказы вытесняются, новые остаются", () => {
    const key = (index: number) => `hash-${String(index).padStart(4, "0")}`;
    const big = new Set(Array.from({ length: DECLINED_LIMIT + 5 }, (_, index) => key(index)));
    const parsed = parseDeclined(serializeDeclined(big));
    expect(parsed.size).toBe(DECLINED_LIMIT);
    expect(parsed.has(key(DECLINED_LIMIT + 4))).toBe(true);
    expect(parsed.has(key(0))).toBe(false);
  });

  it("запись в хранилище и чтение из него", () => {
    const storage = store({ "gena.chat.declined.s1": serializeDeclined(new Set(["abcdabcdabcdabcd"])) });
    expect(readDeclinedSet(storage, "gena.chat.declined.s1").has("abcdabcdabcdabcd")).toBe(true);
    writeDeclinedSet(storage, "gena.chat.declined.s2", new Set(["ffffffffffffffff"]));
    expect(readDeclinedSet(storage, "gena.chat.declined.s2").has("ffffffffffffffff")).toBe(true);
  });
});

describe("отказ: фильтр находок", () => {
  it("отказанная находка не предлагается повторно", async () => {
    const declined = new Set([await valueHash("1 200 ₽")]);
    const kept = await keepDeclinedAway(
      [finding("money", "1 200 ₽"), finding("money", "900 ₽")],
      declined,
    );
    expect(kept.map((item) => item.value)).toEqual(["900 ₽"]);
  });

  it("пустой набор ничего не меняет", async () => {
    const findings = [finding("money", "1 200 ₽")];
    expect(await keepDeclinedAway(findings, new Set())).toEqual(findings);
  });
});

describe("indexFormHash", () => {
  it("считает хеш и кладёт в новый Map", async () => {
    const { hash, next } = await indexFormHash(new Map(), "8 999");
    expect(hash).toBe(await formHash("8 999"));
    expect(next?.get("8 999")).toBe(hash);
  });

  it("повторный lookup не копирует Map", async () => {
    const cache = new Map([["8 999", await formHash("8 999")]]);
    const { hash, next } = await indexFormHash(cache, "8 999");
    expect(hash).toBe(cache.get("8 999"));
    expect(next).toBeNull();
  });

  it("пустая форма — пустой хеш", async () => {
    expect(await indexFormHash(new Map(), "")).toEqual({ hash: "", next: null });
  });
});
