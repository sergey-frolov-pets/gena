import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useDraftStorage } from "./useDraftStorage";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function setup(overrides: Partial<Parameters<typeof useDraftStorage>[0]> = {}) {
  const storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage });
  const draft = ref("");
  const grow = vi.fn();
  const store = useDraftStorage({
    draft,
    activeSessionId: () => "s1",
    activeProjectId: () => "p1",
    autoGrow: grow,
    draftKey: (sessionId, projectId) => `draft:${projectId ?? ""}:${sessionId ?? "new"}`,
    readStoredText: (target, key) => target.getItem(key) ?? "",
    writeStoredText: (target, key, value) => target.setItem(key, value),
    ...overrides,
  });
  return { storage, draft, grow, store };
}

describe("useDraftStorage", () => {
  it("восстанавливает черновик диалога и обновляет автогроу", () => {
    const { storage, draft, grow, store } = setup();
    storage.setItem("draft:p1:s1", "привет");
    store.restoreDraft("s1");
    expect(draft.value).toBe("привет");
    expect(grow).toHaveBeenCalled();
  });

  it("у «нового» диалога свой ключ на каждый проект", () => {
    const { storage, draft, store } = setup();
    storage.setItem("draft:p1:new", "проект один");
    store.restoreDraft(null);
    expect(draft.value).toBe("проект один");
  });

  it("flushDraft пишет сразу, не дожидаясь таймера", () => {
    const { storage, draft, store } = setup();
    draft.value = "строка";
    store.flushDraft();
    expect(storage.getItem("draft:p1:s1")).toBe("строка");
  });

  it("saveDraftSoon пишет через задержку", () => {
    vi.useFakeTimers();
    const { storage, draft, store } = setup();
    draft.value = "позже";
    store.saveDraftSoon();
    expect(storage.getItem("draft:p1:s1")).toBeNull();
    vi.advanceTimersByTime(250);
    expect(storage.getItem("draft:p1:s1")).toBe("позже");
    vi.useRealTimers();
  });

  it("flushDraft отменяет отложенную запись", () => {
    vi.useFakeTimers();
    const { storage, draft, store } = setup();
    draft.value = "а";
    store.saveDraftSoon();
    draft.value = "аб";
    store.flushDraft();
    vi.advanceTimersByTime(500);
    expect(storage.getItem("draft:p1:s1")).toBe("аб");
    vi.useRealTimers();
  });
});
