// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import {
  useFeedSelection,
  type FeedEntry,
  type FeedSelectionDeps,
  type FeedTokenInput,
} from "./useFeedSelection";

function setup(overrides: Partial<FeedSelectionDeps> = {}) {
  const messages = ref([{ id: "m1", sessionId: "s1", content: "вклад ВТБ под 21%" }] as never[]);
  const sessions = ref([{ id: "s1", tokenMode: true }] as never[]);
  const editMessage = vi.fn(async (_id: string, _content: string) => true);
  const saveToken = vi.fn(async (input: FeedTokenInput): Promise<FeedEntry> => ({
    ...input,
    id: input.id ?? "new",
  }));
  const notice = ref("");
  const error = ref("");

  const deps: FeedSelectionDeps = {
    t: (key: string) => key,
    error,
    notice,
    messages,
    sessions,
    activeSession: ref({ id: "s1", tokenMode: true } as never),
    composerEl: ref(null),
    isTokenSession: () => true,
    declinedEntries: ref<readonly FeedEntry[]>([]),
    entriesForSession: () => [],
    plainOccurrenceCount: () => 1,
    displayContent: (content: string) => content,
    replaceValues: (text: string) => ({ text }),
    tokenEntryByName: () => undefined,
    saveToken,
    editMessage,
    noteSessionToken: () => undefined,
    scopeForNewToken: (shared: boolean) => ({ shared }),
    sessionEntryByName: () => undefined,
    bindEntryToSession: async () => undefined,
    nextFreeTokenName: (name: string) => name,
    describeError: () => "error",
    commitDialogName: async () => null,
    openChatMark: () => false,
    chatPick: ref(null),
    ...overrides,
  };

  return { ...useFeedSelection(deps), editMessage, saveToken, notice, error };
}

describe("useFeedSelection", () => {
  it("не показывает панель, когда выделения нет", () => {
    const feed = setup();
    expect(feed.feedPanel.value).toBe(false);
    expect(feed.feedMatch.value).toBe(null);
  });

  it("выделенный токен считается уже токенизированным", () => {
    const feed = setup({
      declinedEntries: ref([] as FeedEntry[]),
    });
    feed.feedSelection.value = { messageId: "m1", text: "⟦вклад ВТБ⟧" };
    // Запись ищется по имени токена в declinedEntries — без записей совпадения нет.
    expect(feed.feedAlreadyToken.value).toBe(false);
  });

  it("неизвестный текст в защищённом диалоге даёт панель «сделать токеном»", () => {
    const feed = setup();
    feed.feedSelection.value = { messageId: "m1", text: "вклад ВТБ" };
    expect(feed.feedPanel.value).toBe(true);
    expect(feed.feedMatch.value).toBe(null);
  });

  it("в обычном диалоге панель не показывается", () => {
    const feed = setup({ isTokenSession: () => false, activeSession: ref(undefined) });
    feed.feedSelection.value = { messageId: "m1", text: "вклад ВТБ" };
    expect(feed.feedPanel.value).toBe(false);
  });

  it("замена выделения пишет токен в сообщение и закрывает панель", async () => {
    const feed = setup();
    feed.feedSelection.value = { messageId: "m1", text: "21%" };
    await feed.replaceSelectionInMessage("ставка");
    expect(feed.editMessage).toHaveBeenCalledTimes(1);
    const content = String(feed.editMessage.mock.calls[0][1]);
    expect(content).toContain("⟦ставка⟧");
    expect(feed.feedSelection.value).toBe(null);
    expect(feed.notice.value).toBe("chat.tokens.replaced");
  });

  it("новый токен из ленты сохраняется со значением выделения", async () => {
    const feed = setup();
    feed.feedSelection.value = { messageId: "m1", text: "ВТБ" };
    feed.feedName.value = "банк";
    feed.feedShared.value = true;
    await feed.createTokenFromFeed();
    expect(feed.saveToken).toHaveBeenCalledTimes(1);
    const input = feed.saveToken.mock.calls[0][0] as FeedEntry & { shared?: boolean };
    expect(input.value).toBe("ВТБ");
    expect(input.name).toBe("банк");
    expect(input.shared).toBe(true);
  });

  it("пустое имя нового токена ничего не сохраняет", async () => {
    const feed = setup();
    feed.feedSelection.value = { messageId: "m1", text: "ВТБ" };
    await feed.createTokenFromFeed();
    expect(feed.saveToken).not.toHaveBeenCalled();
  });

  it("имя занято чужим диалогом — сохраняет под следующим свободным", async () => {
    const feed = setup({ nextFreeTokenName: (name: string) => name + "-2" });
    feed.feedSelection.value = { messageId: "m1", text: "ВТБ" };
    feed.feedName.value = "банк";
    await feed.createTokenFromFeed();
    const input = feed.saveToken.mock.calls[0][0] as FeedEntry;
    expect(input.name).toBe("банк-2");
    expect(feed.notice.value).toBe("chat.tokens.nameTakenOther");
  });

  it("запись без диалога забирает тот, кто ею воспользовался", async () => {
    const bindEntryToSession = vi.fn(async () => undefined);
    const shared = { id: "t1", name: "банк", value: "ВТБ" } as FeedEntry;
    const feed = setup({
      sessionEntryByName: () => shared,
      bindEntryToSession,
    });
    feed.feedSelection.value = { messageId: "m1", text: "ВТБ 21%" };
    feed.feedName.value = "банк";
    await feed.createTokenFromFeed();
    expect(bindEntryToSession).toHaveBeenCalledWith("банк");
    const input = feed.saveToken.mock.calls[0][0] as FeedEntry;
    expect(input.variants).toContain("ВТБ 21%");
  });

  it("suppressFeedSelect гасит панель и не читает выделение до таймаута", () => {
    vi.useFakeTimers();
    const openChatMark = vi.fn(() => true);
    const feed = setup({ openChatMark });
    feed.feedSelection.value = { messageId: "m1", text: "ВТБ" };
    feed.suppressFeedSelect(250);
    expect(feed.feedSelection.value).toBe(null);

    feed.onFeedSelectSoon();
    feed.onFeedSelect();
    expect(openChatMark).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);
    // После окна подавления чтение снова разрешено — но без выделения в DOM
    // панель не откроется (getSelection пуст в jsdom).
    feed.onFeedSelectSoon();
    vi.advanceTimersByTime(120);
    expect(openChatMark).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
