/**
 * Справочник глазами диалога: что видно в этом разговоре, что подсказывается,
 * что держит защиту и как задаётся имя «только здесь».
 */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useDialogDictionary } from "./useDialogDictionary";

interface Entry {
  id: string;
  name: string;
  value: string;
  shared?: boolean;
  sessionId?: string;
  source?: string;
}

function setup(options: {
  sessionId?: string | null;
  entries?: Entry[];
  messages?: { sessionId: string; content: string }[];
  draft?: string;
  aliases?: { name: string; source: string }[];
} = {}) {
  const sessionId = ref<string | null>(options.sessionId ?? null);
  const entries = ref<Entry[]>(options.entries ?? []);
  const messages = ref(options.messages ?? []);
  const draft = ref(options.draft ?? "");
  const aliases = ref(options.aliases ?? []);
  const error = ref("");
  const setAlias = vi.fn(async (id: string, name: string, source: string) => {
    aliases.value = [...aliases.value, { name, source }];
    void id;
  });

  const api = useDialogDictionary({
    sessionId: () => sessionId.value,
    sessions: () =>
      [
        { id: sessionId.value ?? "", tokenAliases: aliases.value },
      ] as never,
    messages: () => messages.value as never,
    draft: () => draft.value,
    entries: () => entries.value as never,
    allNames: () => entries.value.map((entry) => entry.name),
    tokenEntryByName: (name) =>
      entries.value.find((entry) => entry.name === name) as never,
    setSessionTokenAlias: setAlias,
    setError: (text) => {
      error.value = text;
    },
    t: (key) => key,
  });

  return { sessionId, entries, messages, draft, aliases, error, setAlias, ...api };
}

describe("useDialogDictionary", () => {
  it("видит свои, общие и отложенные токены пустого диалога", () => {
    const h = setup({
      sessionId: "s1",
      entries: [
        { id: "a", name: "имя", value: "Сергей", sessionId: "s1" },
        { id: "b", name: "город", value: "Москва", shared: true },
        { id: "c", name: "чужое", value: "чужое", sessionId: "s2" },
      ],
    });
    expect(h.sessionEntries.value.map((entry) => entry.name)).toEqual(["имя", "город"]);
  });

  it("на пустом диалоге отложенный токен ещё виден, чужой — нет", () => {
    const h = setup({ entries: [] });
    h.entries.value = [{ id: "x", name: "имя", value: "Сергей" }];
    h.noteSessionToken(h.entries.value.find((entry) => entry.id === "x") as never);
    expect(h.pendingSessionTokenIds.value).toEqual(["x"]);
    expect(h.sessionEntries.value).toHaveLength(1);

    // После сохранения диалога отложенный токен привязывается к сессии.
    h.sessionId.value = "s1";
    h.entries.value = [{ id: "x", name: "имя", value: "Сергей", sessionId: "s1" }];
    expect(h.sessionEntries.value).toHaveLength(1);
  });

  it("привязка нового токена: к диалогу или пометка «общий»", () => {
    const h = setup({ sessionId: "s1" });
    expect(h.scopeForNewToken(false)).toEqual({ sessionId: "s1", shared: false });
    h.sessionId.value = null;
    expect(h.scopeForNewToken(true)).toEqual({ shared: true });
  });

  it("имя только для диалога подставляет значение исходной записи", () => {
    const h = setup({
      sessionId: "s1",
      entries: [{ id: "a", name: "жена", value: "Инна", sessionId: "s1" }],
      aliases: [{ name: "супруга", source: "жена" }],
    });
    expect(h.dialogTokenLookup("жена")).toBe("Инна");
    expect(h.dialogTokenLookup("супруга")).toBe("Инна");
    expect(h.dialogTokenLookup("нет-такой")).toBeUndefined();
  });

  it("связи держат только то, что этот диалог видит", () => {
    const h = setup({
      sessionId: "s1",
      entries: [
        { id: "a", name: "имя", value: "Сергей", sessionId: "s1" },
        { id: "b", name: "чужое", value: "чужое", sessionId: "s2" },
      ],
      messages: [{ sessionId: "s1", content: "привет ⟦имя⟧ и ⟦чужое⟧" }],
    });
    expect(h.dialogTokenLinks()).toEqual(["имя"]);
  });

  it("дубль имени записи не переписывает справочник", async () => {
    const h = setup({
      sessionId: "s1",
      entries: [
        { id: "a", name: "имя", value: "Сергей", sessionId: "s1" },
        { id: "b", name: "жена", value: "Инна", sessionId: "s1" },
      ],
    });
    expect(await h.commitDialogName("имя", "жена")).toBeNull();
    expect(h.error.value).toBe("tokens.error.name_duplicate");
    expect(h.setAlias).not.toHaveBeenCalled();
  });

  it("свободное имя сохраняется псевдонимом диалога", async () => {
    const h = setup({
      sessionId: "s1",
      entries: [{ id: "a", name: "жена", value: "Инна", sessionId: "s1" }],
    });
    expect(await h.commitDialogName("супруга", "жена")).toBe("супруга");
    expect(h.setAlias).toHaveBeenCalledWith("s1", "супруга", "жена");
  });

  it("на пустом диалоге имя живёт в памяти до сохранения", async () => {
    const h = setup({ sessionId: null, entries: [{ id: "a", name: "жена", value: "Инна" }] });
    expect(await h.commitDialogName("супруга", "жена")).toBe("супруга");
    expect(h.pendingAliases.value).toEqual([{ name: "супруга", source: "жена" }]);
  });

  it("подсказки: сначала справочник, потом имена из диалога", () => {
    const h = setup({
      sessionId: "s1",
      entries: [{ id: "a", name: "имя", value: "Сергей", sessionId: "s1" }],
      messages: [{ sessionId: "s1", content: "⟦случайное⟧ и ⟦имя⟧" }],
    });
    const groups = h.nameSuggestionGroups.value;
    expect(groups.dictionary).toContain("имя");
    expect(groups.dialog).toEqual(["случайное"]);
  });

  it("токен из чужого диалога раскрывается, но своим не становится", () => {
    const h = setup({
      sessionId: "s1",
      entries: [{ id: "a", name: "имя1", value: "Пётр Йолкин", sessionId: "s2", shared: false }],
    });
    expect(h.dialogTokenLookup("имя1")).toBe("Пётр Йолкин");
    expect(h.sessionEntries.value).toEqual([]);
  });
});
