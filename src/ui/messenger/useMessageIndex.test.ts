import { effectScope, type EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/storage/db";
import type { Message, Session } from "@/storage/types";
import { useMessageIndex } from "./useMessageIndex";

vi.mock("@/storage/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/storage/db")>();
  return { ...real, listAllMessages: vi.fn(real.listAllMessages), listMessages: vi.fn(real.listMessages) };
});

const { closeDb, deleteMessage, deleteSession, listAllMessages, listMessages, putMessage, putSession } = db;

let scope: EffectScope;

function session(id: string, patch: Partial<Session> = {}): Session {
  return { id, agentId: "a", title: id, createdAt: 1, updatedAt: 1, messageCount: 1, ...patch };
}

function message(id: string, sessionId: string, content = id, createdAt = 1): Message {
  return { id, sessionId, role: "user", content, createdAt };
}

function texts(list: Message[]): string[] {
  return list.map((item) => item.content);
}

async function setup(sessions: Session[], messages: Message[]) {
  for (const item of sessions) await putSession(item);
  for (const item of messages) await putMessage(item);
  const index = scope.run(() => useMessageIndex())!;
  await index.refresh(() => sessions);
  vi.mocked(listMessages).mockClear();
  return index;
}

beforeEach(() => {
  scope = effectScope();
  vi.mocked(listAllMessages).mockClear();
});

afterEach(async () => {
  scope.stop();
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase("gena");
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("useMessageIndex", () => {
  it("читает всю историю один раз, без изменений не читает ничего", async () => {
    const list = [session("s1"), session("s2")];
    const index = await setup(list, [message("m1", "s1"), message("m2", "s2")]);
    await index.refresh(() => list);
    await index.refresh(() => list);
    expect(texts(index.messagesOf("s1"))).toEqual(["m1"]);
    expect(listAllMessages).toHaveBeenCalledTimes(1);
    expect(listMessages).not.toHaveBeenCalled();
  });

  it("после записи перечитывает только свой диалог", async () => {
    const list = [session("s1"), session("s2")];
    const index = await setup(list, [message("m1", "s1"), message("m2", "s2")]);
    await putMessage(message("m3", "s2", "новое", 5));
    await index.refresh(() => list);
    expect(texts(index.messagesOf("s2"))).toEqual(["m2", "новое"]);
    expect(vi.mocked(listMessages).mock.calls).toEqual([["s2"]]);
    expect(listAllMessages).toHaveBeenCalledTimes(1);
  });

  it("видит правку текста, хотя сессия не изменилась", async () => {
    const list = [session("s1")];
    const index = await setup(list, [message("m1", "s1", "было")]);
    await putMessage(message("m1", "s1", "стало"));
    await index.refresh(() => list);
    expect(texts(index.messagesOf("s1"))).toEqual(["стало"]);
  });

  it("убирает удалённое сообщение и удалённый диалог", async () => {
    const list = [session("s1"), session("s2")];
    const index = await setup(list, [message("m1", "s1"), message("m2", "s1"), message("m3", "s2")]);
    await deleteMessage("m1");
    await deleteSession("s2");
    await index.refresh(() => [list[0]!]);
    expect(texts(index.messagesOf("s1"))).toEqual(["m2"]);
    expect(index.messagesOf("s2")).toEqual([]);
    expect(texts(index.allMessages.value)).toEqual(["m2"]);
  });

  it("запись из другой вкладки видна по отметке сессии", async () => {
    const index = await setup([session("s1")], [message("m1", "s1")]);
    // Чужая вкладка пишет мимо сигнала этой: кладём в базу напрямую.
    await (await db.getDb()).put("messages", message("m2", "s1", "чужое", 5));
    await index.refresh(() => [session("s1", { updatedAt: 5, messageCount: 2 })]);
    expect(texts(index.messagesOf("s1"))).toEqual(["m1", "чужое"]);
  });

  it("после ошибки чтения диалог перечитывается в следующий раз", async () => {
    const list = [session("s1")];
    const index = await setup(list, [message("m1", "s1")]);
    await putMessage(message("m2", "s1", "m2", 5));
    vi.mocked(listMessages).mockRejectedValueOnce(new Error("база занята"));
    await expect(index.refresh(() => list)).rejects.toThrow("база занята");
    await index.refresh(() => list);
    expect(texts(index.messagesOf("s1"))).toEqual(["m1", "m2"]);
  });

  it("все сообщения идут в порядке базы, а внутри диалога — по времени", async () => {
    const list = [session("s1"), session("s2")];
    const index = await setup(list, [message("c", "s1", "c", 1), message("a", "s1", "a", 9), message("b", "s2")]);
    expect(texts(index.allMessages.value)).toEqual(["a", "b", "c"]);
    expect(texts(index.messagesOf("s1"))).toEqual(["c", "a"]);
  });
});
