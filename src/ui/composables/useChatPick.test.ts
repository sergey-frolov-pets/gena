import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useChatPick } from "./useChatPick";
import type { Message } from "@/storage/types";

function message(id: string, content: string): Message {
  return { id, sessionId: "s1", role: "agent", kind: "text", content, at: 0 } as unknown as Message;
}

function setup(content = "перевёл в ВТБ") {
  const messages = ref<Message[]>([message("m1", content)]);
  const messageForms = ref<Record<string, Record<string, string>>>({});
  const editMessage = vi.fn();
  const store = useChatPick({
    messages,
    messageForms,
    keyboardBottom: () => 800,
    spellings: () => [],
    tokenEntryByName: () => ({ value: "ВТБ-банк" }),
    editMessage,
  });
  return { messages, messageForms, editMessage, store };
}

describe("useChatPick", () => {
  it("ставит токен вместо значения и запоминает исходную форму", () => {
    const { messageForms, editMessage, store } = setup();
    store.chatPick.value = {
      messageId: "m1",
      name: "vtb",
      start: 10,
      end: 13,
      tokenized: false,
    };
    store.applyChatToken();
    expect(editMessage).toHaveBeenCalledWith("m1", "перевёл в ⟦vtb⟧");
    expect(messageForms.value.m1).toEqual({ "vtb#0": "ВТБ" });
    expect(store.chatPick.value).toBeNull();
  });

  it("другое написание меняет форму, не переписывая сообщение", () => {
    const { messageForms, editMessage, store } = setup("в ⟦vtb⟧ было пусто");
    store.chatPick.value = {
      messageId: "m1",
      name: "vtb",
      start: 2,
      end: 7,
      tokenized: true,
    };
    store.applyChatSpelling("ВТБ-банк");
    expect(editMessage).not.toHaveBeenCalled();
    expect(messageForms.value.m1).toEqual({ "vtb#0": "ВТБ-банк" });
  });

  it("крестик снимает токен и возвращает форму из сообщения", () => {
    const { messageForms, editMessage, store } = setup("в ⟦vtb⟧ было пусто");
    messageForms.value = { m1: { "vtb#0": "ВТБ-банк" } };
    store.chatPick.value = {
      messageId: "m1",
      name: "vtb",
      start: 2,
      end: 7,
      tokenized: true,
    };
    store.dismissChatPick();
    expect(editMessage).toHaveBeenCalledWith("m1", "в ВТБ-банк было пусто");
    expect(store.chatPick.value).toBeNull();
  });

  it("clear гасит облачко и якорь", () => {
    const { store } = setup();
    store.chatPick.value = {
      messageId: "m1",
      name: "vtb",
      start: 10,
      end: 13,
      tokenized: false,
    };
    store.chatPickAnchor.value = { left: 1, top: 2, below: true };
    store.clearChatPick();
    expect(store.chatPick.value).toBeNull();
    expect(store.chatPickAnchor.value).toBeNull();
  });
});
