/**
 * Контракт токен-подсистемы: набор полей, которые ждёт шаблон ChatView.
 *
 * Проверяем именно контракт, а не поведение: поведение покрыто тестами
 * отдельных хуков (useTokenMode, useOccurrences, useSelectionToken и др.).
 */
import { describe, expect, it } from "vitest";
import { useChatTokens, type ChatTokensDeps } from "./useChatTokens";

/** Любое поле: и значение, и вызов, и `.value` — всё возвращает себя же. */
const anyValue: any = new Proxy(function () {} as any, {
  get: (_t, prop) => (prop === Symbol.toPrimitive ? () => 0 : anyValue),
  apply: () => anyValue,
});

const DEPS = ["activeSession", "agentTokenOnly", "busy", "clearFeedSelection", "commitDialogName", "compact", "composerEl", "composerField", "composerMeasuring", "composerOpen", "dialogTokenLinks", "dialogTokenLookup", "dismissFieldPick", "displayContent", "displayValues", "draft", "ensureTokens", "error", "holdVoiceSend", "isAutoToken", "isSharedToken", "isTokenSession", "keyboardBottom", "noteSessionToken", "notice", "onComposerSelect", "onFeedSelectSoon", "pendingTokenMode", "pendingTokenSend", "privacyFindText", "privacyHighlightFindings", "scopeForNewToken", "sessionEntries", "setDraftFromField", "showNotice", "syncComposerField", "t", "visibleTokenNames"];

function makeDeps(): ChatTokensDeps {
  return Object.fromEntries(DEPS.map((k) => [k, anyValue])) as unknown as ChatTokensDeps;
}

const EXPECTED = [
  "tokenLockOpen", "tokenLockText", "toggleTokenMode", "tokenSheetOpen",
  "tokenPickOpen", "tokenNames", "tokenTrigger", "tokenPickNames",
  "tokenPickVisible", "toggleTokenPick", "leaveTokenMode", "hasComposerSelection",
  "isPointerDown", "onComposerPointerDown", "onComposerPointerUp", "onComposerSelectSoon",
  "onComposerRelease", "hideTokenPicks", "onDocSelectionChange", "dismissSelection",
  "disposeSelectionGesture", "toVisibleOffset", "insertTokenName", "onComposerInput",
  "messageForms", "markedContent", "tokenForms", "touchForms",
  "spellingsOf", "declinedEntries", "refusedOffers", "offerKey",
  "offerSpans", "highlightParts", "chatPick", "chatPickAnchor",
  "chatPickBox", "chatSpellings", "placeChatPick", "scheduleChatPickPlace",
  "openChatMark", "applyChatToken", "applyChatSpelling", "dismissChatPick",
  "clearChatPick", "disposeChatPick", "occurrenceList", "occurrenceIndex",
  "occurrenceNeedle", "occurrenceToken", "occurrenceMessageId", "occurrenceCaseSensitive",
  "occurrencePicking", "occurrenceTotal", "occurrenceCurrent", "occurrenceBlockedHint",
  "plainOccurrenceCount", "refreshOccurrences", "startOccurrences", "finishOccurrences",
  "stepOccurrence", "ensureOccurrenceState", "selectionRange", "selectionName",
  "selectionCaseSensitive", "selectionShared", "selectionSource", "selectionConfirm",
  "selectionForcedNew", "selectionMatch", "selectionAlreadyToken", "selectionBanner",
  "bannerFragment", "bannerToken", "bannerScope", "clearSelection",
  "pendingReplaceAll", "pendingReplaceAllCount", "tokenSessionNow", "askReplaceAll",
  "cancelReplaceAll", "replaceAllOccurrences", "onReplaceClick", "settleOccurrences",
  "sessionEntryByName", "bindEntryToSession", "applySelectionToken", "applySelectionDialogName",
  "confirmSelectionReplace", "createTokenFromSelection",
];

describe("useChatTokens", () => {
  it("возвращает весь набор полей, который ждёт ChatView", () => {
    const api = useChatTokens(makeDeps());
    expect(Object.keys(api).sort()).toEqual([...EXPECTED].sort());
  });

  it("строится без исключений на пустых зависимостях", () => {
    expect(() => useChatTokens(makeDeps())).not.toThrow();
  });

  it("не мутирует переданный объект зависимостей", () => {
    const deps = makeDeps();
    const before = Object.keys(deps).sort();
    useChatTokens(deps);
    expect(Object.keys(deps).sort()).toEqual(before);
  });
});
