/**
 * Регрессия: `sessions`/`messages` — реактивные прокси Vue, а IndexedDB
 * клонирует объекты структурно и падает на Proxy (DataCloneError).
 * Из-за этого «Отправить» создавал сессию, но сообщение не появлялось.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  activeSessionId,
  appendMessage,
  clearMessages,
  createSession,
  deleteMessagesFrom,
  loadMessages,
  messages,
  pinSession,
  removeMessage,
  removeMessageByServerId,
  renameSession,
  sessions,
  setSessionTags,
} from "@/lib/app/store";
import { closeDb, listMessages } from "@/storage/db";

describe("store: сессия и сообщения", () => {
  beforeEach(async () => {
    await closeDb();
    sessions.value = [];
    messages.value = [];
    activeSessionId.value = null;
  });

  it("первая реплика создаёт сессию, сохраняет сообщение и обновляет updatedAt", async () => {
    const session = await createSession("agent-store-1", "Тест");
    await loadMessages(session.id);
    const message = await appendMessage(session.id, "user", "привет");

    expect(message.content).toBe("привет");
    expect(messages.value.map((m) => m.content)).toEqual(["привет"]);
    expect(await listMessages(session.id)).toHaveLength(1);

    const stored = sessions.value.find((s) => s.id === session.id);
    expect(stored?.messageCount).toBe(1);
    expect(stored?.updatedAt).toBeGreaterThanOrEqual(session.createdAt);
  });

  it("переименование и закрепление не падают на реактивном прокси", async () => {
    const session = await createSession("agent-store-2", "Старое имя");

    await renameSession(session.id, "Новое имя");
    await pinSession(session.id, true);

    const stored = sessions.value.find((s) => s.id === session.id);
    expect(stored?.title).toBe("Новое имя");
    expect(stored?.pinned).toBe(true);
  });

  it("теги диалога сохраняются и снимаются пустым списком", async () => {
    const session = await createSession("agent-store-tags", "С тегами");

    await setSessionTags(session.id, [" Работа ", "работа", "дом"]);
    let stored = sessions.value.find((s) => s.id === session.id);
    expect(stored?.tags).toEqual(["Работа", "дом"]);

    await setSessionTags(session.id, []);
    stored = sessions.value.find((s) => s.id === session.id);
    expect(stored?.tags).toBeUndefined();
  });

  it("история закрытого диалога не подставляется в открытый", async () => {
    const first = await createSession("agent-store-3", "Первый");
    await appendMessage(first.id, "user", "из первого");
    const second = await createSession("agent-store-3", "Второй");
    await appendMessage(second.id, "user", "из второго");

    // Открыли первый, тут же второй: поздний ответ на первый не должен всплыть.
    const slow = loadMessages(first.id);
    await loadMessages(second.id);
    await slow;

    expect(activeSessionId.value).toBe(second.id);
    expect(messages.value.map((m) => m.content)).toEqual(["из второго"]);
  });

  it("«Повторить ответ» в закрытом диалоге чистит хвост именно своего диалога", async () => {
    const first = await createSession("agent-store-5", "Первый");
    const question = await appendMessage(first.id, "user", "вопрос");
    await appendMessage(first.id, "assistant", "ответ");
    const second = await createSession("agent-store-5", "Второй");
    await appendMessage(second.id, "user", "другое");
    // Открыт другой диалог: `messages` держит только его сообщения.
    await loadMessages(second.id);

    await deleteMessagesFrom(first.id, question.createdAt);

    expect(await listMessages(first.id)).toEqual([]);
    expect((await listMessages(second.id)).map((m) => m.content)).toEqual(["другое"]);
  });

  it("removeMessage убирает реплику из истории и выравнивает счётчик диалога", async () => {
    const session = await createSession("agent-store-6", "Диалог");
    await loadMessages(session.id);
    await appendMessage(session.id, "user", "первая");
    const dropped = await appendMessage(session.id, "user", "вторая");

    await removeMessage(dropped);

    expect(messages.value.map((m) => m.content)).toEqual(["первая"]);
    expect((await listMessages(session.id)).map((m) => m.content)).toEqual(["первая"]);
    expect(sessions.value.find((s) => s.id === session.id)?.messageCount).toBe(1);
  });

  it("removeMessageByServerId убирает сообщение по id агента (message.delete)", async () => {
    const session = await createSession("agent-store-7", "Диалог");
    await loadMessages(session.id);
    await appendMessage(session.id, "user", "вопрос");
    await appendMessage(session.id, "assistant", "старый ответ", undefined, undefined, 10, "srv-1");
    await appendMessage(session.id, "assistant", "новый ответ", undefined, undefined, 10, "srv-2");

    expect(await removeMessageByServerId(session.id, "srv-1")).toBe(true);

    expect(messages.value.map((m) => m.content)).toEqual(["вопрос", "новый ответ"]);
    // Повторное удаление того же id — не ошибка, просто «нечего удалять».
    expect(await removeMessageByServerId(session.id, "srv-1")).toBe(false);
    expect(sessions.value.find((s) => s.id === session.id)?.messageCount).toBe(2);
  });

  it("clearMessages закрывает диалог и не даёт дочитать его историю", async () => {
    const session = await createSession("agent-store-4", "Диалог");
    await appendMessage(session.id, "user", "привет");

    const pending = loadMessages(session.id);
    clearMessages();
    await pending;

    expect(activeSessionId.value).toBeNull();
    expect(messages.value).toEqual([]);
  });
});

/**
 * Регрессия: догон хода (`turn.resume`) приносит финальный ответ ещё раз, и он
 * ложился в ленту вторым сообщением — «старый ответ на новую реплику».
 * Ответ опознаётся по `serverId`, повтор в историю не пишется.
 */
describe("store: повтор ответа с тем же serverId", () => {
  beforeEach(async () => {
    await closeDb();
    sessions.value = [];
    messages.value = [];
    activeSessionId.value = null;
  });

  it("второй appendMessage с тем же serverId не плодит сообщение", async () => {
    const session = await createSession("agent-store-dup", "Дубли");
    await loadMessages(session.id);

    const first = await appendMessage(
      session.id,
      "assistant",
      "ответ",
      undefined,
      undefined,
      undefined,
      "srv-dup",
    );
    const again = await appendMessage(
      session.id,
      "assistant",
      "ответ",
      undefined,
      undefined,
      undefined,
      "srv-dup",
    );

    expect(messages.value).toHaveLength(1);
    expect(again.id).toBe(first.id);
    expect(await listMessages(session.id)).toHaveLength(1);
    expect(sessions.value.find((s) => s.id === session.id)?.messageCount).toBe(1);
  });
});
