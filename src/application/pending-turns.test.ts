/**
 * Хранилище незавершённых ходов: помнит отправку, забывает по ответу,
 * не путает диалоги. Проверяем на поддельном хранилище, без localStorage.
 */
import { describe, expect, it } from "vitest";
import { createPendingTurns } from "./pending-turns";
import { PENDING_KEY } from "@/domain/turn/draft";

function harness(max?: number) {
  const data = new Map<string, string>();
  const writes: string[] = [];
  const store = createPendingTurns({
    read: (key) => data.get(key) ?? null,
    write: (key, raw) => {
      writes.push(key);
      data.set(key, raw);
    },
    max,
  });
  return { store, data, writes };
}

const turn = (sessionId: string, text: string, at = 1000) => ({ sessionId, text, at });

describe("хранилище незавершённых ходов", () => {
  it("пусто — пустой список", () => {
    const { store } = harness();
    expect(store.list()).toEqual([]);
    expect(store.forSession("a")).toBeNull();
  });

  it("помнит отправку и отдаёт её диалогу", () => {
    const { store, data } = harness();
    store.remember(turn("a", "вопрос"));
    expect(store.forSession("a")).toMatchObject({ sessionId: "a", text: "вопрос" });
    expect(data.has(PENDING_KEY)).toBe(true);
  });

  it("диалоги не путаются", () => {
    const { store } = harness();
    store.remember(turn("a", "один"));
    store.remember(turn("b", "два"));
    expect(store.forSession("a")?.text).toBe("один");
    expect(store.forSession("b")?.text).toBe("два");
    expect(store.forSession("c")).toBeNull();
  });

  it("ответ пришёл — ход забыт, остальные остаются", () => {
    const { store } = harness();
    store.remember(turn("a", "один"));
    store.remember(turn("b", "два"));
    store.forget("a", "один");
    expect(store.forSession("a")).toBeNull();
    expect(store.forSession("b")?.text).toBe("два");
  });

  it("битое хранилище не роняет чтение", () => {
    const data = new Map([[PENDING_KEY, "{не json"]]);
    const store = createPendingTurns({ read: (k) => data.get(k) ?? null, write: () => {} });
    expect(store.list()).toEqual([]);
  });

  it("держит не больше своего предела", () => {
    const { store } = harness(2);
    store.remember(turn("a", "1"));
    store.remember(turn("b", "2"));
    store.remember(turn("c", "3"));
    expect(store.list().map((t) => t.sessionId)).toEqual(["b", "c"]);
  });
});
