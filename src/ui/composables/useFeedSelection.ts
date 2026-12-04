import { computed, ref, type Ref } from "vue";
import { findSelectionEntry } from "@/domain/token/selection";
import { formatToken } from "@/domain/token/format";
import { replaceSelectionWithToken, replaceTokenWithValue } from "@/lib/tokens/message-replace";
import type { Message, Session } from "@/storage/types";
import type { LocaleKey } from "@/i18n/types";

/**
 * Запись справочника в том виде, в каком она нужна выделению в ленте.
 *
 * Структурный тип, а не импорт `TokenEntry`: компоузбл не тянет реестр
 * токенов, поэтому проверяется обычным typecheck и в тестах подставляется
 * заглушкой.
 */
export interface FeedEntry {
  id: string;
  name: string;
  value: string;
  variants?: string[];
  note?: string;
  caseSensitive?: boolean;
  sessionId?: string;
  shared?: boolean;
}

/** Запись справочника на запись: у новой ещё нет id. */
export type FeedTokenInput = Omit<FeedEntry, "id"> & { id?: string };

/** Выделенный фрагмент сообщения ленты: текст и сообщение, где он лежит. */
export interface FeedSelection {
  messageId: string;
  text: string;
}

export interface FeedSelectionDeps {
  t: (key: LocaleKey, params?: Record<string, string | number>) => string;
  error: Ref<string>;
  notice: Ref<string>;
  messages: Ref<Message[]>;
  sessions: Ref<Session[]>;
  activeSession: Ref<Session | undefined>;
  composerEl: Ref<HTMLTextAreaElement | null>;
  isTokenSession: (session: Session | undefined) => boolean;
  /** Записи, которые человек уже отклонил: по ним не предлагаем токен. */
  declinedEntries: Ref<readonly FeedEntry[]>;
  /** Записи, действующие в диалоге: для пересчёта хранимого текста. */
  entriesForSession: (id: string | null) => readonly FeedEntry[] | undefined;
  plainOccurrenceCount: (text: string) => number;
  /** Текст сообщения так, как его видит человек (токены ↔ значения). */
  displayContent: (content: string) => string;
  replaceValues: (
    text: string,
    onHit?: (hit: { name: string; form: string }) => void,
    entries?: readonly FeedEntry[],
  ) => { text: string };
  tokenEntryByName: (name: string) => FeedEntry | undefined | null;
  saveToken: (input: FeedTokenInput) => Promise<FeedEntry>;
  /** Правка сообщения: важно только, прошла ли она (true/запись/false). */
  editMessage: (id: string, content: string) => Promise<unknown>;
  noteSessionToken: (entry: FeedEntry) => void;
  scopeForNewToken: (shared: boolean) => Record<string, unknown>;
  /** Запись диалога по имени: чужой справочник при выделении в ленте не решает. */
  sessionEntryByName: (name: string) => FeedEntry | undefined | null;
  /** Запись без диалога привязывается к тому, кто ею первым воспользовался. */
  bindEntryToSession: (name: string) => Promise<void>;
  /** Свободное имя, если выбранное занято записью другого диалога. */
  nextFreeTokenName: (name: string) => string;
  describeError: (error: unknown) => string;
  commitDialogName: (name: string, fallback: string) => Promise<string | null | undefined>;
  /** Открыть облачко у подсвеченного «жёлтого» значения. */
  openChatMark: (mark: HTMLElement, messageId: string) => boolean;
  /** Облачко ленты: его надо гасить, когда панель забрала выделение себе. */
  chatPick: Ref<unknown>;
}

/**
 * Выделение в ленте сообщений и плашка под полем ввода.
 *
 * Плашка «под полем» живёт только при открытом поле, а на телефоне человек
 * часто выделяет значение прямо в ответе агента. Поэтому у ленты своя панель:
 * известное значение — заменить в этом сообщении, новое — записать в справочник.
 */
export function useFeedSelection(deps: FeedSelectionDeps) {
  const selection = ref<FeedSelection | null>(null);
  /** Имя нового токена для фрагмента из ленты. */
  const name = ref("");
  /** Новый токен из ленты — общий для всех диалогов. */
  const shared = ref(false);

  /** Запись справочника, совпадающая с выделением в ленте. */
  const match = computed<FeedEntry | null>(() => {
    const picked = selection.value;
    if (!picked) return null;
    return findSelectionEntry(picked.text, deps.declinedEntries.value) as FeedEntry | null;
  });

  /** Выделен ровно канонический токен — заменять в сообщении нечего. */
  const alreadyToken = computed(() => {
    const picked = selection.value;
    const found = match.value;
    if (!picked || !found) return false;
    return picked.text.trim() === formatToken(found.name);
  });

  /** Панель под полем: показываем, когда есть что предложить. */
  const panel = computed(() => {
    const picked = selection.value;
    if (!picked || !deps.isTokenSession(deps.activeSession.value)) return false;
    if (alreadyToken.value) return true;
    if (!match.value) return true;
    return deps.plainOccurrenceCount(picked.text) > 1;
  });

  function clear(): void {
    selection.value = null;
    name.value = "";
    shared.value = false;
  }

  /**
   * Токен под пальцем или курсором.
   *
   * На телефоне тап не создаёт выделения, поэтому ⟦имя⟧ в сообщении ищем по
   * каретке в точке нажатия: попали внутрь ⟦…⟧ — открываем ту же панель, что
   * и при выделении.
   */
  function tokenAtPoint(x: number, y: number): FeedSelection | null {
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let node: Node | null = null;
    let offset = 0;
    const range = doc.caretRangeFromPoint?.(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    } else {
      const pos = doc.caretPositionFromPoint?.(x, y);
      if (pos) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    const text = node.textContent ?? "";
    if (!text.includes("⟦")) return null;
    const open = text.lastIndexOf("⟦", Math.max(0, offset - 1));
    if (open < 0) return null;
    const close = text.indexOf("⟧", open + 1);
    if (close < 0 || offset > close + 1) return null;
    const host = node.parentElement?.closest?.("[data-message-id]") as HTMLElement | null;
    const messageId = host?.dataset?.messageId ?? "";
    if (!messageId) return null;
    return { messageId, text: text.slice(open, close + 1) };
  }

  /** Тап по токену: до этого момента пустое выделение не закрывает панель. */
  let tapUntil = 0;

  /** Тап по ⟦токену⟧ в ленте открывает панель с парой «токен ↔ значение». */
  function pickTokenAt(x: number, y: number): boolean {
    if (!deps.isTokenSession(deps.activeSession.value)) return false;
    const picked = tokenAtPoint(x, y);
    if (!picked) return false;
    const known = findSelectionEntry(picked.text, deps.declinedEntries.value) as FeedEntry | null;
    if (!known) return false;
    tapUntil = Date.now() + 500;
    selection.value = picked;
    name.value = known.name;
    return true;
  }

  /** Что выделено в ленте: текст и сообщение, внутри которого он лежит. */
  function readSelection(): void {
    if (Date.now() < suppressUntil) return;
    if (!deps.isTokenSession(deps.activeSession.value)) {
      clear();
      return;
    }
    const el = deps.composerEl.value;
    if (el && document.activeElement === el) return;
    // Тап по полю самой панели сбрасывает выделение в ленте, но закрывать её
    // из-за этого нельзя: поле с набранным именем исчезало из-под пальца.
    if ((document.activeElement as HTMLElement | null)?.closest?.(".chat-panel__selection")) {
      return;
    }
    const sel = window.getSelection?.();
    const text = sel?.toString().trim() ?? "";
    if (!sel || sel.rangeCount === 0 || text.length < 2 || text.length > 300) {
      // Тап по токену сам открыл панель — пустое выделение её не закрывает.
      if (Date.now() >= tapUntil) clear();
      return;
    }
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
    const host = element?.closest?.("[data-message-id]") as HTMLElement | null;
    const messageId = host?.dataset?.messageId ?? "";
    if (!messageId) {
      clear();
      return;
    }
    const mark = element?.closest?.(".md-token, .md-offer") as HTMLElement | null;
    // Жёлтое одно значение — облачко с готовым токеном, без поля переименования.
    // Токен и жёлтое с несколькими вхождениями идут в панель под полем.
    if (mark?.classList.contains("md-offer") && deps.plainOccurrenceCount(text) <= 1) {
      if (deps.openChatMark(mark, messageId)) {
        clear();
        return;
      }
    } else if (mark) {
      deps.chatPick.value = null;
    }
    const changed = selection.value?.messageId !== messageId || selection.value?.text !== text;
    selection.value = { messageId, text };
    if (changed) {
      const known = findSelectionEntry(text, deps.declinedEntries.value) as FeedEntry | null;
      name.value = known ? known.name : "";
    }
  }

  let selectTimer = 0;
  /** До этого момента чтение выделения молчит: смена «значения ⇄ токены»
   *  перерисовывает HTML и selectionchange снова открывал облачко. */
  let suppressUntil = 0;

  /** На время `ms` не открывать панель/облачко из выделения ленты. */
  function suppressSelect(ms = 250): void {
    suppressUntil = Date.now() + ms;
    window.clearTimeout(selectTimer);
    selectTimer = 0;
    clear();
  }

  /** Выделение в ленте с задержкой: на телефоне маркеры двигаются после touchend. */
  function readSelectionSoon(): void {
    if (Date.now() < suppressUntil) return;
    window.clearTimeout(selectTimer);
    selectTimer = window.setTimeout(readSelection, 120);
  }

  /**
   * Заменить выделенный фрагмент сообщения токеном.
   *
   * В ленте текст показан человеку (значения или токены — как выбрано), поэтому
   * заменяем в отображаемом тексте и пересчитываем хранимый: в защищённом режиме
   * значения на диск не попадают.
   */
  async function replaceSelectionInMessage(tokenName?: string): Promise<void> {
    const picked = selection.value;
    const entryName = tokenName ?? match.value?.name ?? "";
    if (!picked || !entryName) return;
    const message = deps.messages.value.find((item) => item.id === picked.messageId);
    if (!message) {
      clear();
      return;
    }
    const session = deps.sessions.value.find((item) => item.id === message.sessionId);
    const shown = deps.displayContent(message.content);
    const replaced = replaceSelectionWithToken(shown, picked.text, entryName);
    clear();
    if (!replaced.replaced) return;
    const nextStored = deps.isTokenSession(session)
      ? deps.replaceValues(replaced.text, undefined, deps.entriesForSession(session?.id ?? null)).text
      : replaced.text;
    if (await deps.editMessage(message.id, nextStored)) {
      deps.notice.value = deps.t("chat.tokens.replaced", { count: 1 });
    }
  }

  /**
   * Отменить токенизацию одного вхождения: вернуть значение на место ⟦токена⟧.
   *
   * Меняем только этот токен в этом сообщении — остальные остаются скрытыми.
   * Если сообщение в защищённом режиме, отправка всё равно токенизирует текст
   * заново, поэтому значение в переписке агенту не уходит.
   */
  async function untokenizeSelectionInMessage(): Promise<void> {
    const picked = selection.value;
    const found = match.value;
    if (!picked || !found) return;
    const message = deps.messages.value.find((item) => item.id === picked.messageId);
    if (!message) {
      clear();
      return;
    }
    const result = replaceTokenWithValue(message.content, found.name, found.value);
    clear();
    if (!result.replaced) return;
    if (await deps.editMessage(message.id, result.text)) {
      deps.notice.value = deps.t("chat.tokens.untokenized");
    }
  }

  /** Новый токен из выделения в ленте: пишем в справочник, текст не трогаем. */
  async function createTokenFromFeed(): Promise<void> {
    const picked = selection.value;
    const tokenName = name.value.trim();
    if (!picked || !tokenName) return;
    deps.error.value = "";
    try {
      const existing = deps.sessionEntryByName(tokenName);
      if (existing) {
        // Запись без диалога забирает тот, кто ею воспользовался первым.
        await deps.bindEntryToSession(existing.name);
        const own = deps.sessionEntryByName(existing.name) ?? existing;
        const variants = [...(own.variants ?? [])];
        const known = [own.value, ...variants].some(
          (item) => item.trim().toLocaleLowerCase() === picked.text.trim().toLocaleLowerCase(),
        );
        if (!known) variants.push(picked.text.trim());
        await deps.saveToken({
          id: own.id,
          name: own.name,
          value: own.value,
          variants,
          note: own.note,
          caseSensitive: own.caseSensitive,
          sessionId: own.sessionId,
          shared: own.shared,
        });
        await replaceSelectionInMessage(own.name);
      } else {
        // Имя занято чужим диалогом — берём следующее свободное.
        const finalName = deps.nextFreeTokenName(tokenName);
        const created = await deps.saveToken({
          name: finalName,
          value: picked.text,
          ...deps.scopeForNewToken(shared.value),
        } as FeedTokenInput);
        deps.noteSessionToken(created);
        await replaceSelectionInMessage(finalName);
        deps.notice.value =
          finalName === tokenName
            ? deps.t("chat.tokens.created")
            : deps.t("chat.tokens.nameTakenOther", { name: finalName });
      }
    } catch (e) {
      deps.error.value = deps.describeError(e);
    }
  }

  /** Известное выделение с новым именем: переименовать запись и заменить. */
  async function applyDialogName(): Promise<void> {
    const found = match.value;
    if (!found) return;
    const tokenName = await deps.commitDialogName(name.value, found.name);
    if (!tokenName) return;
    await replaceSelectionInMessage(tokenName);
  }

  /** Таймер отложенного чтения выделения — гасим при уходе с экрана. */
  function dispose(): void {
    window.clearTimeout(selectTimer);
  }

  return {
    disposeFeedSelection: dispose,
    feedSelection: selection,
    feedName: name,
    feedShared: shared,
    feedMatch: match,
    feedAlreadyToken: alreadyToken,
    feedPanel: panel,
    clearFeedSelection: clear,
    suppressFeedSelect: suppressSelect,
    onFeedSelect: readSelection,
    onFeedSelectSoon: readSelectionSoon,
    tokenAtPoint,
    pickTokenAt,
    replaceSelectionInMessage,
    untokenizeSelectionInMessage,
    createTokenFromFeed,
    applyFeedDialogName: applyDialogName,
  };
}
