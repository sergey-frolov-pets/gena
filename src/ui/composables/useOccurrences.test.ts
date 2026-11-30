import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useOccurrences } from "./useOccurrences";
import type { Message } from "@/storage/types";

function message(id: string, content: string, role: "user" | "agent" = "user"): Message {
  return { id, sessionId: "s1", role, kind: "text", content, at: 0 } as unknown as Message;
}

vi.stubGlobal("document", { querySelector: () => null });

function setup(overrides: Partial<Parameters<typeof useOccurrences>[0]> = {}) {
  const draft = ref("На вкладе ВТБ лежит 100000, ещё ВТБ рядом");
  const messages = ref<Message[]>([message("m1", "перевёл в ВТБ")]);
  const store = useOccurrences({
    draft,
    messages,
    tokenSession: () => true,
    visibleOffset: (offset) => offset,
    composerEl: () => null,
    tokenEntryByName: () => ({ caseSensitive: false }),
    t: ((key: string, params?: Record<string, string | number>) =>
      params ? `${key}:${JSON.stringify(params)}` : key) as never,
    selection: () => ({ text: "ВТБ", name: "vtb" }),
    ...overrides,
  });
  return { draft, messages, store };
}

describe("useOccurrences", () => {
  it("считает вхождения в поле и в ленте", () => {
    const { store } = setup();
    expect(store.plainOccurrenceCount("ВТБ")).toBe(3);
  });

  it("в незащищённом режиме лента не считается", () => {
    const { store } = setup({ tokenSession: () => false });
    expect(store.plainOccurrenceCount("ВТБ")).toBe(2);
  });

  it("серия: start заполняет список, step идёт по кругу, finish очищает", () => {
    const onFinish = vi.fn();
    const { store } = setup({ onFinish });
    store.startOccurrences("ВТБ", "vtb");
    expect(store.occurrenceTotal.value).toBe(3);
    expect(store.occurrenceIndex.value).toBe(0);
    store.stepOccurrence(1);
    expect(store.occurrenceIndex.value).toBe(1);
    store.stepOccurrence(-1);
    store.stepOccurrence(-1);
    expect(store.occurrenceIndex.value).toBe(2);
    store.finishOccurrences();
    expect(store.occurrenceTotal.value).toBe(0);
    expect(store.occurrenceNeedle.value).toBe("");
    expect(onFinish).toHaveBeenCalled();
  });

  it("из ответа агента вхождения берутся только в защищённом режиме", () => {
    const { store } = setup({
      messages: ref([message("m2", "в ВТБ", "agent")]),
      tokenSession: () => false,
    });
    store.startOccurrences("ВТБ", "vtb");
    expect(store.occurrenceTotal.value).toBe(2);
    expect(store.occurrenceBlocked.value.mode).toBe(1);
  });

  it("ensure берёт значение из выделения и не дублирует серию", () => {
    const { store } = setup();
    expect(store.ensureOccurrenceState()).toBe(true);
    expect(store.occurrenceNeedle.value).toBe("ВТБ");
    expect(store.occurrenceToken.value).toBe("vtb");
    expect(store.ensureOccurrenceState()).toBe(true);
  });

  it("ensure молчит, если выделения нет", () => {
    const { store } = setup({ selection: () => null });
    expect(store.ensureOccurrenceState()).toBe(false);
    expect(store.occurrenceNeedle.value).toBe("");
  });
});
