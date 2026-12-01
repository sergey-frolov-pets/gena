/**
 * Токен из выделения: что уходит в справочник, что — только в этот диалог
 * и когда вставка возвращает каретку в поле.
 */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { TokenEntry, TokenInput } from "@/lib/tokens/registry";
import { useSelectionToken } from "./useSelectionToken";

function entry(over: Partial<TokenEntry> = {}): TokenEntry {
  return {
    id: over.id ?? "t1",
    name: over.name ?? "город",
    value: over.value ?? "Москва",
    sessionId: over.sessionId,
    shared: over.shared,
    variants: over.variants,
    note: over.note,
    caseSensitive: over.caseSensitive,
    ...over,
  } as TokenEntry;
}

function setup(
  options: {
    text?: string;
    entries?: TokenEntry[];
    session?: string | null;
    /** Имя, которое уже занято чужим диалогом. */
    taken?: string;
  } = {},
) {
  const text = options.text ?? "Еду в город";
  const draft = ref(text);
  const sessionEntries = ref<TokenEntry[]>(options.entries ?? [entry()]);
  const selectionRange = ref<{ start: number; end: number; text: string } | null>({
    start: 6,
    end: 11,
    text: "город",
  });
  const selectionName = ref("город");
  const selectionCaseSensitive = ref(false);
  const selectionShared = ref(false);
  const selectionConfirm = ref<{ name: string } | null>(null);
  const selectionMatch = ref<{ name: string } | null>({ name: "город" });
  const notice = ref("");
  const error = ref("");
  const area = { focus: vi.fn(), setSelectionRange: vi.fn() } as unknown as HTMLTextAreaElement;

  const clearSelection = vi.fn();
  const syncComposerField = vi.fn();
  const toVisibleOffset = vi.fn((_t: string, offset: number) => offset);
  const startOccurrences = vi.fn();
  const finish = vi.fn();
  const saveToken = vi.fn(async (input: TokenInput) => entry(input as Partial<TokenEntry>));
  const noteSessionToken = vi.fn();
  const commitDialogName = vi.fn(async (name: string) => name);
  const describeError = vi.fn((failure: unknown) =>
    failure instanceof Error ? failure.message : "ошибка",
  );
  const t = vi.fn((_key: string, params?: Record<string, string | number>) =>
    params?.name ? `занято: ${params.name}` : "создано",
  );

  const api = useSelectionToken({
    draft,
    tokenForms: new Map<string, string>(),
    sessionEntries: () => sessionEntries.value,
    activeSessionId: () => (options.session === undefined ? "s1" : options.session),
    selectionRange,
    selectionName,
    selectionCaseSensitive,
    selectionShared,
    selectionMatch: () => selectionMatch.value,
    selectionConfirm,
    clearSelection,
    composerEl: () => area,
    syncComposerField,
    toVisibleOffset,
    startOccurrences,
    settleOccurrences: () => {
      if (finish.mock.calls.length === 0) finish();
    },
    commitDialogName,
    saveToken,
    nextFreeTokenName: (name) => (name === options.taken ? `${name}-2` : name),
    scopeForNewToken: (shared) => (shared ? { shared } : { sessionId: "s1", shared }),
    noteSessionToken,
    describeError: (failure) => describeError(failure),
    t: t as never,
    notice,
    error,
  });

  return {
    api,
    draft,
    sessionEntries,
    selectionRange,
    selectionName,
    selectionCaseSensitive,
    selectionShared,
    selectionConfirm,
    selectionMatch,
    notice,
    error,
    area,
    clearSelection,
    syncComposerField,
    toVisibleOffset,
    startOccurrences,
    finish,
    saveToken,
    noteSessionToken,
    commitDialogName,
    describeError,
  };
}

describe("useSelectionToken", () => {
  it("ищет запись диалога по имени без учёта регистра", () => {
    const s = setup({ entries: [entry({ name: "Город" })] });
    expect(s.api.sessionEntryByName("город")?.id).toBe("t1");
    expect(s.api.sessionEntryByName("деревня")).toBeUndefined();
  });

  it("запись без диалога привязывает к диалогу при первом использовании", async () => {
    const s = setup({ entries: [entry()] });
    await s.api.bindEntryToSession("город");
    expect(s.saveToken).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t1", sessionId: "s1", shared: false }),
    );
  });

  it("явно общую запись не отбирает у всех", async () => {
    const s = setup({ entries: [entry({ shared: true })] });
    await s.api.bindEntryToSession("город");
    expect(s.saveToken).not.toHaveBeenCalled();
  });

  it("уже привязанную запись не переписывает и без диалога не трогает", async () => {
    const bound = setup({ entries: [entry({ sessionId: "s1" })] });
    await bound.api.bindEntryToSession("город");
    expect(bound.saveToken).not.toHaveBeenCalled();

    const anonymous = setup({ session: null });
    await anonymous.api.bindEntryToSession("город");
    expect(anonymous.saveToken).not.toHaveBeenCalled();
  });

  it("без выделения вставка ничего не делает", async () => {
    const s = setup();
    s.selectionRange.value = null;
    await s.api.applySelectionToken("город");
    expect(s.saveToken).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("Еду в город");
  });

  it("вставляет токен, показывает выбранную форму и ставит каретку", async () => {
    const s = setup();
    await s.api.applySelectionToken("город");
    expect(s.draft.value).toBe("Еду в ⟦город⟧");
    expect(s.clearSelection).toHaveBeenCalled();
    expect(s.syncComposerField).toHaveBeenCalled();
    expect(s.area.focus).toHaveBeenCalled();
    expect(s.area.setSelectionRange).toHaveBeenCalledWith(13, 13);
    expect(s.startOccurrences).toHaveBeenCalledWith("город", "город");
  });

  it("даёт имя только этому диалогу: справочник остаётся прежним", async () => {
    const s = setup();
    s.api.applySelectionDialogName();
    await vi.waitFor(() => expect(s.draft.value).toBe("Еду в ⟦город⟧"));
    expect(s.commitDialogName).toHaveBeenCalledWith("город", "город");
    expect(s.finish).toHaveBeenCalled();
  });

  it("отказ от имени (пустое или занятое) оставляет текст как был", async () => {
    const s = setup();
    s.commitDialogName.mockResolvedValueOnce(null as never);
    await s.api.applySelectionDialogName();
    expect(s.draft.value).toBe("Еду в город");
    expect(s.clearSelection).not.toHaveBeenCalled();
  });

  it("без известного значения плашку имени не применяет", async () => {
    const s = setup();
    s.selectionMatch.value = null;
    await s.api.applySelectionDialogName();
    expect(s.commitDialogName).not.toHaveBeenCalled();
  });

  it("подтверждение замены без записи только снимает выделение", () => {
    const s = setup();
    s.selectionConfirm.value = null;
    s.api.confirmSelectionReplace();
    expect(s.clearSelection).toHaveBeenCalled();
    expect(s.startOccurrences).not.toHaveBeenCalled();
  });

  it("подтверждение замены вставляет готовый токен", async () => {
    const s = setup();
    s.selectionConfirm.value = { name: "город" };
    s.api.confirmSelectionReplace();
    await vi.waitFor(() => expect(s.draft.value).toBe("Еду в ⟦город⟧"));
    expect(s.startOccurrences).toHaveBeenCalledWith("город", "город");
  });

  it("новый токен: имя свободно — пишет как есть и подсказывает, что создан", async () => {
    const s = setup({ text: "Еду в Тверь", entries: [] });
    s.selectionRange.value = { start: 6, end: 11, text: "Тверь" };
    s.selectionName.value = "Тверь";
    await s.api.createTokenFromSelection();
    expect(s.saveToken).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Тверь", value: "Тверь", caseSensitive: false }),
    );
    expect(s.noteSessionToken).toHaveBeenCalled();
    expect(s.notice.value).toBe("создано");
    expect(s.draft.value).toBe("Еду в ⟦Тверь⟧");
  });

  it("имя занято чужим диалогом — нумерует и говорит об этом", async () => {
    const s = setup({ text: "Еду в Тверь", entries: [], taken: "Тверь" });
    s.selectionRange.value = { start: 6, end: 11, text: "Тверь" };
    s.selectionName.value = "Тверь";
    await s.api.createTokenFromSelection();
    expect(s.saveToken).toHaveBeenCalledWith(expect.objectContaining({ name: "Тверь-2" }));
    expect(s.notice.value).toBe("занято: Тверь-2");
    expect(s.draft.value).toBe("Еду в ⟦Тверь-2⟧");
  });

  it("известное имя с незнакомым написанием дописывает вариант", async () => {
    const s = setup({ entries: [entry({ shared: true })] });
    await s.api.createTokenFromSelection();
    expect(s.saveToken).toHaveBeenCalledWith(expect.objectContaining({ id: "t1", shared: true }));
    expect(s.saveToken.mock.calls.at(-1)?.[0]).toMatchObject({ variants: ["город"] });
  });

  it("известное написание вариант не дублирует", async () => {
    const s = setup({ entries: [entry({ sessionId: "s1", variants: ["городе"] })], text: "Еду в городе" });
    s.selectionRange.value = { start: 6, end: 12, text: "городе" };
    await s.api.createTokenFromSelection();
    expect(s.saveToken.mock.calls.at(-1)?.[0]).toMatchObject({ variants: ["городе"] });
  });

  it("регистр нового токена берётся из плашки", async () => {
    const s = setup({ text: "Еду в Тверь", entries: [] });
    s.selectionRange.value = { start: 6, end: 11, text: "Тверь" };
    s.selectionName.value = "Тверь";
    s.selectionCaseSensitive.value = true;
    await s.api.createTokenFromSelection();
    expect(s.saveToken).toHaveBeenCalledWith(expect.objectContaining({ caseSensitive: true }));
  });

  it("общий токен получает shared вместо диалога", async () => {
    const s = setup({ text: "Еду в Тверь", entries: [] });
    s.selectionRange.value = { start: 6, end: 11, text: "Тверь" };
    s.selectionName.value = "Тверь";
    s.selectionShared.value = true;
    await s.api.createTokenFromSelection();
    expect(s.saveToken).toHaveBeenCalledWith(expect.objectContaining({ shared: true }));
  });

  it("без имени или без выделения токен не создаётся", async () => {
    const empty = setup({ entries: [] });
    empty.selectionName.value = "   ";
    await empty.api.createTokenFromSelection();
    expect(empty.saveToken).not.toHaveBeenCalled();

    const noRange = setup({ entries: [] });
    noRange.selectionRange.value = null;
    await noRange.api.createTokenFromSelection();
    expect(noRange.saveToken).not.toHaveBeenCalled();
  });

  it("ошибку справочника переводит в текст поля", async () => {
    const s = setup({ text: "Еду в Тверь", entries: [] });
    s.selectionRange.value = { start: 6, end: 11, text: "Тверь" };
    s.selectionName.value = "Тверь";
    s.saveToken.mockRejectedValueOnce(new Error("нет места"));
    await s.api.createTokenFromSelection();
    expect(s.error.value).toBe("нет места");
    expect(s.draft.value).toBe("Еду в Тверь");
  });
});
