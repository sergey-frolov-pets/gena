/**
 * Очередь реплик: восстановление, отложенная запись и «записать сейчас».
 * Хранилище и таймеры подменяются — проверяем без IndexedDB.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueueStore } from "./queue-store";
import type { PreparedDocument } from "@/domain/documents";

interface Item {
  id: string;
  sessionId?: string;
  persist: boolean;
  text: string;
  images: unknown[];
  docs: PreparedDocument[];
  at?: number;
}

const item = (id: string, text = id): Item => ({
  id,
  persist: true,
  text,
  images: [],
  docs: [],
});

function harness(options: { raw?: unknown; saveFails?: boolean; delayMs?: number } = {}) {
  const saved: unknown[][] = [];
  let current: Item[] = [];
  const store = createQueueStore<Item>({
    load: async () => options.raw ?? [],
    save: async (items) => {
      if (options.saveFails) throw new Error("quota");
      saved.push(items);
    },
    adapt: (entry) => ({ ...item(entry.id, entry.text), sessionId: entry.sessionId, at: entry.at }),
    items: () => current,
    delayMs: options.delayMs ?? 400,
    now: () => 1_000,
  });
  return { store, saved, setItems: (list: Item[]) => (current = list), getItems: () => current };
}

describe("хранилище очереди", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("до восстановления не сохраняет", async () => {
    const h = harness();
    h.setItems([item("1")]);
    h.store.scheduleSave();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.saved).toEqual([]);
  });

  it("сохраняет не сразу, а через паузу", async () => {
    const h = harness();
    await h.store.restore();
    h.setItems([item("1"), item("2")]);
    h.store.scheduleSave();
    await vi.advanceTimersByTimeAsync(200);
    expect(h.saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(h.saved.length).toBe(1);
    expect(h.saved[0].length).toBe(2);
  });

  it("пачка правок — одна запись, с последним состоянием", async () => {
    const h = harness();
    await h.store.restore();
    h.setItems([item("1")]);
    h.store.scheduleSave();
    h.setItems([item("1"), item("2")]);
    h.store.scheduleSave();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.saved.length).toBe(1);
    expect(h.saved[0].length).toBe(2);
  });

  it("flush пишет сразу, не дожидаясь паузы", async () => {
    const h = harness();
    await h.store.restore();
    h.setItems([item("1")]);
    h.store.scheduleSave();
    h.store.flush();
    await Promise.resolve();
    expect(h.saved.length).toBe(1);
    expect(h.store.dirty()).toBe(false);
  });

  it("восстановление чистит битые записи и считает потерянные картинки", async () => {
    const raw = [
      { id: "a", persist: true, text: "раз", docs: [], at: 5, imagesDropped: 2 },
      { мусор: true },
      { id: "b", persist: true, text: "  ", docs: [], at: 6, imagesDropped: 0 },
    ];
    const h = harness({ raw });
    const result = await h.store.restore();
    expect(result.items.map((i) => i.id)).toEqual(["a"]);
    expect(result.lostImages).toBe(2);
    expect(result.skipped).toBe(2);
    expect(h.store.loaded.value).toBe(true);
    // Само восстановление не пишет: иначе стёрло бы ещё не применённые
    // реплики. Чистку делает вызывающий — после того как положил items к себе.
    await vi.advanceTimersByTimeAsync(500);
    expect(h.saved).toEqual([]);
    h.setItems(result.items);
    h.store.scheduleSave();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.saved.length).toBe(1);
    expect(h.saved[0].length).toBe(1);
  });

  it("упавшее хранилище не роняет очередь", async () => {
    const h = harness({ saveFails: true });
    await h.store.restore();
    h.setItems([item("1")]);
    h.store.scheduleSave();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.getItems().length).toBe(1);
  });

  it("чтение упало — поднимаемся с пустой очередью", async () => {
    const store = createQueueStore<Item>({
      load: async () => {
        throw new Error("no db");
      },
      save: async () => {},
      adapt: (entry) => item(entry.id),
      items: () => [],
    });
    const result = await store.restore();
    expect(result.items).toEqual([]);
    expect(store.loaded.value).toBe(true);
  });
});
