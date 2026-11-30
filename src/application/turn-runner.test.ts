/**
 * Очередь по диалогам: потолок одновременных ходов, чужие диалоги, удалённые
 * сессии и «не ушло — вернуть в начало». Проверяем через поддельный dispatch,
 * без Vue-компонента.
 */
import { describe, expect, it } from "vitest";
import { createTurnRunner, isBusySession, pickRunnable } from "./turn-runner";

interface Item {
  id: string;
  sessionId?: string;
}

interface Harness {
  runner: ReturnType<typeof createTurnRunner<Item>>;
  sent: { id: string; sessionId?: string }[];
  errors: unknown[];
  missing: () => number;
  /** Закрыть ход: освободить диалог для следующей реплики. */
  finish: (sessionId: string) => void;
}

function harness(options: {
  limit?: number;
  result?: (item: Item) => boolean;
  throwOn?: (item: Item) => boolean;
  sessions?: string[];
} = {}): Harness {
  const sent: { id: string; sessionId?: string }[] = [];
  const errors: unknown[] = [];
  let missing = 0;
  const open = new Set<string>();
  const sessions = new Set<string>(options.sessions ?? ["a", "b", "c", "d"]);

  const runner = createTurnRunner<Item>({
    limit: options.limit,
    dispatch: async (item, sessionId) => {
      sent.push({ id: item.id, sessionId });
      if (options.throwOn?.(item)) throw new Error("network");
      const ok = options.result ? options.result(item) : true;
      // Ход открыт сразу: отправка состоялась, ответ ещё идёт.
      if (ok && sessionId) open.add(sessionId);
      return ok;
    },
    hasTurn: (sessionId) => open.has(sessionId),
    openTurnIds: () => open,
    sessionExists: (sessionId) => sessions.has(sessionId),
    onError: (error) => errors.push(error),
    onMissingSession: () => {
      missing += 1;
    },
  });

  return {
    runner,
    sent,
    errors,
    missing: () => missing,
    finish: (sessionId) => open.delete(sessionId),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("правила планирования", () => {
  it("занятый диалог не берёт ещё одну реплику", () => {
    expect(isBusySession({ a: {} }, [], "a")).toBe(true);
    expect(isBusySession({}, ["a"], "a")).toBe(true);
    expect(isBusySession({}, [], "a")).toBe(false);
    expect(isBusySession({ a: {} }, ["a"], null)).toBe(false);
  });

  it("потолок одновременных ходов перекрывает очередь", () => {
    const queue: Item[] = [{ id: "1", sessionId: "a" }, { id: "2", sessionId: "b" }];
    expect(pickRunnable(queue, { isBusy: () => false, live: 3, limit: 3 })).toBeUndefined();
    expect(pickRunnable(queue, { isBusy: () => false, live: 2, limit: 3 })?.id).toBe("1");
  });

  it("упавший диалог пропускается, остальные идут", () => {
    const queue: Item[] = [{ id: "1", sessionId: "a" }, { id: "2", sessionId: "b" }];
    const picked = pickRunnable(queue, {
      isBusy: () => false,
      live: 0,
      limit: 3,
      skipSessionId: "a",
    });
    expect(picked?.id).toBe("2");
  });
});

describe("счётчик работающих диалогов", () => {
  it("пустое состояние — ноль", () => {
    expect(harness().runner.live()).toBe(0);
  });

  it("один диалог не считается дважды: ход и начатая отправка", async () => {
    const h = harness();
    h.runner.push({ id: "1", sessionId: "a" });
    await h.runner.pump();
    await settle();
    // Ход открыт и отметка отправки уже снята — всё равно один диалог.
    expect(h.runner.live()).toBe(1);
    h.runner.markDispatching("a", true);
    expect(h.runner.live()).toBe(1);
  });
});

describe("раздатчик очереди", () => {
  it("две реплики одного диалога не уходят одновременно", async () => {
    const h = harness();
    h.runner.push({ id: "1", sessionId: "a" }, { id: "2", sessionId: "a" });
    await h.runner.pump();
    await settle();
    expect(h.sent.map((s) => s.id)).toEqual(["1"]);
    expect(h.runner.isBusy("a")).toBe(true);
    h.finish("a");
    expect(h.runner.isBusy("a")).toBe(false);
    await h.runner.pump();
    await settle();
    expect(h.sent.map((s) => s.id)).toEqual(["1", "2"]);
  });

  it("диалоги идут параллельно до потолка, дальше ждут", async () => {
    const h = harness({ limit: 2 });
    h.runner.push(
      { id: "1", sessionId: "a" },
      { id: "2", sessionId: "b" },
      { id: "3", sessionId: "c" },
    );
    await h.runner.pump();
    await settle();
    expect(h.sent.map((s) => s.id)).toEqual(["1", "2"]);
    expect(h.runner.queue.value.map((item) => item.id)).toEqual(["3"]);
  });

  it("не ушло — реплика возвращается в начало очереди без круга повторов", async () => {
    const h = harness({ result: () => false });
    h.runner.push({ id: "1", sessionId: "a" }, { id: "2", sessionId: "b" });
    await h.runner.pump();
    await settle();
    expect(h.sent.map((s) => s.id)).toEqual(["1", "2"]);
    expect(h.runner.queue.value.map((item) => item.id)).toEqual(["1", "2"]);
    expect(h.runner.isBusy("a")).toBe(false);
  });

  it("реплика удалённого диалога выбрасывается, остальные идут", async () => {
    const h = harness({ sessions: ["b"] });
    h.runner.push({ id: "1", sessionId: "a" }, { id: "2", sessionId: "b" });
    await h.runner.pump();
    await settle();
    expect(h.sent.map((s) => s.id)).toEqual(["2"]);
    expect(h.missing()).toBe(1);
  });

  it("ошибка отправки попадает в интерфейс, реплика остаётся в очереди", async () => {
    const h = harness({ throwOn: (item) => item.id === "1" });
    h.runner.push({ id: "1", sessionId: "a" });
    await h.runner.pump();
    await settle();
    expect(h.errors).toHaveLength(1);
    expect((h.errors[0] as Error).message).toBe("network");
    expect(h.sent.map((s) => s.id)).toEqual(["1"]);
    expect(h.runner.queue.value.map((item) => item.id)).toEqual(["1"]);
    expect(h.runner.isBusy("a")).toBe(false);
  });
});

describe("догон незавершённого хода", () => {
  it("пускает один догон на диалог", async () => {
    const h = harness();
    let started = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const task = async () => {
      started += 1;
      await gate;
    };
    const first = h.runner.withResume("a", task);
    expect(await h.runner.withResume("a", task)).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(started).toBe(1);
  });

  it("занятый диалог не догоняем", async () => {
    const h = harness();
    h.runner.push({ id: "1", sessionId: "a" });
    await h.runner.pump();
    await settle();
    let called = false;
    expect(await h.runner.withResume("a", async () => { called = true; })).toBe(false);
    expect(called).toBe(false);
  });

  it("упавший догон освобождает диалог", async () => {
    const h = harness();
    await expect(h.runner.withResume("a", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await h.runner.withResume("a", async () => {})).toBe(true);
  });
});
