/**
 * Очередь реплик между перезагрузками: подъём, чистка, запуск раздачи.
 *
 * Проверяем то, что раньше держалось на трёх watcher'ах во вью и ломалось
 * незаметно: восстановленное не стирается первой же записью, реплики
 * удалённых диалогов уходят, а `pump` не зовётся, пока список диалогов не
 * прочитан.
 */
import { nextTick, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreparedDocument } from "@/domain/documents";
import type { RestoredQueue } from "@/domain/queue";
import type { Session } from "@/storage/types";

const listQueued = vi.fn();
const replaceQueued = vi.fn();

vi.mock("@/storage/queue", () => ({
  listQueued: () => listQueued(),
  replaceQueued: (items: unknown) => replaceQueued(items),
}));

const { useChatQueue } = await import("./useChatQueue");

interface Item {
  id: string;
  sessionId?: string;
  persist: boolean;
  text: string;
  images: unknown[];
  docs: PreparedDocument[];
  at: number;
}

const adapt = (item: RestoredQueue): Item => ({
  id: item.id,
  sessionId: item.sessionId,
  persist: item.persist,
  text: item.text,
  images: [],
  docs: item.docs,
  at: item.at,
});

function queued(id: string, sessionId?: string): Item {
  return { id, sessionId, persist: true, text: id, images: [], docs: [], at: 0 };
}

function restored(id: string, sessionId?: string, imagesDropped = 0): RestoredQueue {
  return { id, sessionId, persist: true, text: id, docs: [], imagesDropped, at: 0 } as RestoredQueue;
}

function session(id: string): Session {
  return { id, title: id, agentId: "a", createdAt: 0 } as Session;
}

function setup() {
  const queue = ref<Item[]>([]);
  const sessions = ref<Session[]>([session("s1")]);
  const sessionsLoaded = ref(false);
  const notice = ref("");
  const pump = vi.fn();
  const t = ((key: string) => key) as never;

  const api = useChatQueue<Item>({
    queue,
    sessions,
    sessionsLoaded,
    pump,
    adapt,
    notice,
    t,
  });

  return { api, queue, sessions, sessionsLoaded, notice, pump };
}

beforeEach(() => {
  listQueued.mockReset();
  replaceQueued.mockReset();
  listQueued.mockResolvedValue([]);
  replaceQueued.mockResolvedValue(undefined);
  vi.useRealTimers();
});

describe("useChatQueue", () => {
  it("подъём ставит восстановленное перед тем, что уже в памяти", async () => {
    const s = setup();
    s.queue.value = [queued("fresh")];
    listQueued.mockResolvedValue([restored("old")]);

    await s.api.restoreQueue();

    expect(s.queue.value.map((item) => item.id)).toEqual(["old", "fresh"]);
  });

  it("потерянные картинки дают предупреждение и перезапись стора", async () => {
    const s = setup();
    vi.useFakeTimers();
    listQueued.mockResolvedValue([restored("old", "s1", 2)]);

    await s.api.restoreQueue();
    // Перезапись отложенная — ждём её таймер.
    expect(replaceQueued).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);

    expect(s.notice.value).toBe("chat.queue.imagesLost");
    expect(replaceQueued).toHaveBeenCalled();
  });

  it("битые записи не предупреждают, но стор переписывается", async () => {
    const s = setup();
    vi.useFakeTimers();
    // Мусор в сторе: `readQueued` его выбрасывает и просит перезапись.
    listQueued.mockResolvedValue([{ garbage: true }]);

    await s.api.restoreQueue();
    expect(replaceQueued).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);

    expect(s.notice.value).toBe("");
    expect(s.queue.value).toEqual([]);
    expect(replaceQueued).toHaveBeenCalledWith([]);
  });

  it("чистка убирает реплики удалённых диалогов и не трогает реплики без диалога", () => {
    const s = setup();
    s.queue.value = [queued("a", "s1"), queued("b", "gone"), queued("c")];

    s.api.pruneQueue();

    expect(s.queue.value.map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("пустой список диалогов — не повод выбрасывать очередь", () => {
    const s = setup();
    s.sessions.value = [];
    s.queue.value = [queued("a", "s1")];

    s.api.pruneQueue();

    expect(s.queue.value).toHaveLength(1);
  });

  it("раздача стартует, когда сессии прочитаны и очередь поднята", async () => {
    const s = setup();
    listQueued.mockResolvedValue([restored("old", "s1")]);

    await s.api.restoreQueue();
    expect(s.pump).not.toHaveBeenCalled();

    s.sessionsLoaded.value = true;
    await nextTick();
    expect(s.pump).toHaveBeenCalledTimes(1);
  });

  it("пустая очередь не дёргает раздачу", async () => {
    const s = setup();
    s.sessionsLoaded.value = false;
    await nextTick();

    await s.api.restoreQueue();
    s.sessionsLoaded.value = true;
    await nextTick();

    expect(s.pump).not.toHaveBeenCalled();
  });

  it("удаление диалога чистит очередь через watcher", async () => {
    const s = setup();
    s.sessions.value = [session("s1"), session("s2")];
    s.queue.value = [queued("a", "s2")];
    await nextTick();

    s.sessions.value = [session("s1")];
    await nextTick();

    expect(s.queue.value).toEqual([]);
  });

  it("запись идёт с паузой, flush пишет сразу", async () => {
    const s = setup();
    listQueued.mockResolvedValue([]);
    await s.api.restoreQueue();
    replaceQueued.mockClear();
    vi.useFakeTimers();

    s.queue.value = [queued("a", "s1")];
    await nextTick();
    expect(replaceQueued).not.toHaveBeenCalled();

    s.api.flushQueue();
    expect(replaceQueued).toHaveBeenCalledTimes(1);
  });
});
