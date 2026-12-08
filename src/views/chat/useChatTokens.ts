/**
 * Токен-подсистема чата: режим токенов, выделение, подсветка, вхождения,
 * замена по всем вхождениям и баннер выбора.
 *
 * Срез 7e рефакторинга ChatView: код перенесён как есть, поведение не менялось.
 */
import { onBeforeUnmount, watch } from "vue";
import { tokenErrorText } from "@/domain/tokens/errorText";
import { describeError } from "@/lib/app/errors";
import { activeSessionId, editMessage, loadMessages, messages, setSessionTokenMode } from "@/lib/app/store";
import { visibleOffsetForDraft } from "@/lib/tokens/display";
import { formLookup } from "@/lib/tokens/forms";
import { TokenError, nextFreeTokenName, saveToken, tokenEntries, tokenEntryByName } from "@/lib/tokens/registry";
import { useChatPick } from "@/ui/composables/useChatPick";
import { useOccurrenceReplace } from "@/views/chat/useOccurrenceReplace";
import { useOccurrences } from "@/ui/composables/useOccurrences";
import { useSelectionBanner } from "@/ui/composables/useSelectionBanner";
import { useSelectionGesture } from "@/ui/composables/useSelectionGesture";
import { useSelectionToken } from "@/views/chat/useSelectionToken";
import { useTokenComposer } from "@/views/chat/useTokenComposer";
import { useTokenHighlight } from "@/views/chat/useTokenHighlight";
import { useTokenMode } from "@/views/chat/useTokenMode";

/**
 * Зависимости из ChatView. Типы — `any` временно (шаг 7e-2): уточнять их
 * безопаснее, когда подсистема станет отдельным компонентом.
 */
export interface ChatTokensDeps {
  activeSession: any;
  agentTokenOnly: any;
  busy: any;
  clearFeedSelection: any;
  commitDialogName: any;
  compact: any;
  composerEl: any;
  composerField: any;
  composerMeasuring: any;
  composerOpen: any;
  dialogTokenLinks: any;
  dialogTokenLookup: any;
  dismissFieldPick: any;
  displayContent: any;
  displayValues: any;
  draft: any;
  ensureTokens: any;
  error: any;
  holdVoiceSend: any;
  isAutoToken: any;
  isSharedToken: any;
  isTokenSession: any;
  keyboardBottom: any;
  noteSessionToken: any;
  notice: any;
  onComposerSelect: any;
  onFeedSelectSoon: any;
  pendingTokenMode: any;
  pendingTokenSend: any;
  privacyFindText: any;
  privacyHighlightFindings: any;
  scopeForNewToken: any;
  sessionEntries: any;
  setDraftFromField: any;
  showNotice: any;
  syncComposerField: any;
  t: any;
  visibleTokenNames: any;
}

export function useChatTokens(deps: ChatTokensDeps) {
  const {
    activeSession, agentTokenOnly, busy, clearFeedSelection,
    commitDialogName, compact, composerEl, composerField,
    composerMeasuring, composerOpen, dialogTokenLinks, dialogTokenLookup,
    dismissFieldPick, displayContent, displayValues, draft,
    ensureTokens, error, holdVoiceSend, isAutoToken,
    isSharedToken, isTokenSession, keyboardBottom, noteSessionToken,
    notice, onComposerSelect, onFeedSelectSoon, pendingTokenMode,
    pendingTokenSend, privacyFindText, privacyHighlightFindings, scopeForNewToken,
    sessionEntries, setDraftFromField, showNotice, syncComposerField,
    t, visibleTokenNames,
  } = deps;


  const {
    tokenLockOpen,
    tokenLockText,
    toggleTokenMode,
    tokenSheetOpen,
    tokenPickOpen,
    tokenNames,
    tokenTrigger,
    tokenPickNames,
    tokenPickVisible,
    toggleTokenPick,
    leaveTokenMode,
  } = useTokenMode({
    busy: () => busy.value,
    setError: (text) => {
      error.value = text;
    },
    session: () => activeSession.value,
    isTokenSession,
    ensureTokens,
    dialogTokenLinks,
    agentTokenOnly: () => agentTokenOnly.value,
    entries: () => tokenEntries.value,
    visibleNames: () => visibleTokenNames.value,
    setPendingTokenMode: (value) => {
      pendingTokenMode.value = value;
    },
    setSessionTokenMode,
    reloadMessages: loadMessages,
    showNotice,
    describeError: (e) => describeError(e, t),
    t,
  });

  const {
    hasComposerSelection,
    isPointerDown,
    onPointerDown: onComposerPointerDown,
    onPointerUp: onComposerPointerUp,
    selectSoon: onComposerSelectSoon,
    release: onComposerRelease,
    hidePicks: hideTokenPicks,
    onDocSelectionChange,
    dismiss: dismissSelection,
    dispose: disposeSelectionGesture,
  } = useSelectionGesture({
    composerEl: () => composerEl.value,
    measuring: () => composerMeasuring.value,
    onSelect: () => onComposerSelect(),
    onFeedSelect: () => onFeedSelectSoon(),
    // Кликом мимо только прячем UI — closeFieldPick снимал бы токен обратно.
    closeFieldPick: () => dismissFieldPick(),
    closeChatPick: () => clearChatPick(),
    clearSelection: () => clearSelection(),
    clearFeedSelection: () => clearFeedSelection(),
    finishOccurrences: () => finishOccurrences(),
    holdVoiceSend: () => holdVoiceSend(),
  });

  const {
    toVisibleOffset,
    insertTokenName,
    onComposerInput,
  } = useTokenComposer({
    draft: () => draft.value,
    composerEl: () => composerEl.value,
    composerField: () => composerField.value,
    displayValues: () => displayValues.value,
    entries: () => sessionEntries.value,
    tokenForms: () => tokenForms,
    tokenLookup: dialogTokenLookup,
    tokenTrigger: () => tokenTrigger.value,
    tokenPickOpen: () => tokenPickOpen.value,
    setDraft: (text) => {
      draft.value = text;
    },
    setDraftFromField,
    setTokenTrigger: (value) => {
      tokenTrigger.value = value;
    },
    setTokenPickOpen: (value) => {
      tokenPickOpen.value = value;
    },
    compact: () => compact.value,
    composerOpen: () => composerOpen.value,
    openComposer: () => {
      composerOpen.value = true;
    },
    hasSelection: () => Boolean(selectionRange.value),
    hasComposerSelection,
    onComposerSelectSoon,
    ensureTokens,
  });


  const {
    messageForms,
    markedContent,
    tokenForms,
    touchForms,
    spellingsOf,
    declinedEntries,
    refusedOffers,
    offerKey,
    offerSpans,
    highlightParts,
  } = useTokenHighlight({
    session: () => activeSession.value,
    draft: () => draft.value,
    displayValues: () => displayValues.value,
    entries: () => sessionEntries.value,
    privacyText: () => privacyFindText.value,
    privacyFindings: () => privacyHighlightFindings.value,
    isTokenSession,
    displayContent,
    tokenEntryByName,
    dialogTokenLookup,
    isAutoToken,
    isSharedToken,
  });





  const {
    chatPick,
    chatPickAnchor,
    chatPickBox,
    chatSpellings,
    placeChatPick,
    scheduleChatPickPlace,
    openChatMark,
    applyChatToken,
    applyChatSpelling,
    dismissChatPick,
    clearChatPick,
    disposeChatPick,
  } = useChatPick({
    messages,
    messageForms,
    keyboardBottom: () => keyboardBottom.value,
    spellings: (name) => spellingsOf(name),
    tokenEntryByName,
    editMessage,
  });

  onBeforeUnmount(disposeChatPick);


  const {
    occurrenceList,
    occurrenceIndex,
    occurrenceNeedle,
    occurrenceToken,
    occurrenceMessageId,
    occurrenceCaseSensitive,
    occurrencePicking,
    occurrenceTotal,
    occurrenceCurrent,
    occurrenceBlockedHint,
    plainOccurrenceCount,
    refreshOccurrences,
    startOccurrences,
    finishOccurrences,
    stepOccurrence,
    ensureOccurrenceState,
  } = useOccurrences({
    draft,
    messages,
    tokenSession: () => isTokenSession(activeSession.value),
    visibleOffset: (offset) =>
      visibleOffsetForDraft(
        draft.value,
        offset,
        displayValues.value,
        formLookup(tokenForms),
        dialogTokenLookup,
      ),
    composerEl: () => composerEl.value,
    tokenEntryByName,
    selection: () => {
      const range = selectionRange.value;
      const name = selectionMatch.value?.name ?? "";
      return range && name ? { text: range.text, name } : null;
    },
    t,
    onFinish: () => cancelReplaceAll(),
  });


  const {
    selectionRange,
    selectionName,
    selectionCaseSensitive,
    selectionShared,
    selectionSource,
    selectionConfirm,
    selectionForcedNew,
    selectionMatch,
    selectionAlreadyToken,
    selectionBanner,
    bannerFragment,
    bannerToken,
    bannerScope,
    clearSelection,
  } = useSelectionBanner({
    entries: () => declinedEntries.value,
    tokenSession: () => isTokenSession(activeSession.value),
    pendingSend: pendingTokenSend,
    occurrences: {
      token: occurrenceToken,
      needle: occurrenceNeedle,
      total: occurrenceTotal,
      current: occurrenceCurrent,
    },
    t: (key) => t(key),
  });

  const {
    pendingReplaceAll,
    pendingReplaceAllCount,
    tokenSessionNow,
    askReplaceAll,
    cancelReplaceAll,
    replaceAllOccurrences,
    onReplaceClick,
    settleOccurrences,
  } = useOccurrenceReplace({
    draft,
    messages,
    tokenForms,
    tokenSession: () => isTokenSession(activeSession.value),
    series: {
      current: occurrenceCurrent,
      index: occurrenceIndex,
      needle: occurrenceNeedle,
      token: occurrenceToken,
      total: occurrenceTotal,
      caseSensitive: occurrenceCaseSensitive,
      refresh: refreshOccurrences,
      finish: finishOccurrences,
      ensure: ensureOccurrenceState,
    },
    editMessage,
    clearSelection,
    selectionMatch: () => selectionMatch.value,
    applySelectionToken: (name) => applySelectionToken(name),
    notice,
    t,
  });

  const {
    sessionEntryByName,
    bindEntryToSession,
    applySelectionToken,
    applySelectionDialogName,
    confirmSelectionReplace,
    createTokenFromSelection,
  } = useSelectionToken({
    draft,
    tokenForms,
    sessionEntries: () => sessionEntries.value,
    activeSessionId: () => activeSessionId.value,
    selectionRange,
    selectionName,
    selectionCaseSensitive,
    selectionShared,
    selectionMatch: () => selectionMatch.value,
    selectionConfirm,
    clearSelection,
    composerEl: () => composerEl.value,
    syncComposerField: () => syncComposerField(),
    toVisibleOffset,
    startOccurrences,
    settleOccurrences,
    commitDialogName,
    saveToken,
    nextFreeTokenName,
    scopeForNewToken,
    noteSessionToken,
    describeError: (failure) =>
      failure instanceof TokenError
        ? tokenErrorText(failure.code, t)
        : t("tokens.error.save_failed"),
    t: (key, params) => t(key as Parameters<typeof t>[0], params),
    notice,
    error,
  });

  watch(chatPick, () => void placeChatPick(), { flush: "post" });

  return {
    tokenLockOpen, tokenLockText, toggleTokenMode, tokenSheetOpen,
    tokenPickOpen, tokenNames, tokenTrigger, tokenPickNames,
    tokenPickVisible, toggleTokenPick, leaveTokenMode, hasComposerSelection,
    isPointerDown, onComposerPointerDown, onComposerPointerUp, onComposerSelectSoon,
    onComposerRelease, hideTokenPicks, onDocSelectionChange, dismissSelection,
    disposeSelectionGesture, toVisibleOffset, insertTokenName, onComposerInput,
    messageForms, markedContent, tokenForms, touchForms,
    spellingsOf, declinedEntries, refusedOffers, offerKey,
    offerSpans, highlightParts, chatPick, chatPickAnchor,
    chatPickBox, chatSpellings, placeChatPick, scheduleChatPickPlace,
    openChatMark, applyChatToken, applyChatSpelling, dismissChatPick,
    clearChatPick, disposeChatPick, occurrenceList, occurrenceIndex,
    occurrenceNeedle, occurrenceToken, occurrenceMessageId, occurrenceCaseSensitive,
    occurrencePicking, occurrenceTotal, occurrenceCurrent, occurrenceBlockedHint,
    plainOccurrenceCount, refreshOccurrences, startOccurrences, finishOccurrences,
    stepOccurrence, ensureOccurrenceState, selectionRange, selectionName,
    selectionCaseSensitive, selectionShared, selectionSource, selectionConfirm,
    selectionForcedNew, selectionMatch, selectionAlreadyToken, selectionBanner,
    bannerFragment, bannerToken, bannerScope, clearSelection,
    pendingReplaceAll, pendingReplaceAllCount, tokenSessionNow, askReplaceAll,
    cancelReplaceAll, replaceAllOccurrences, onReplaceClick, settleOccurrences,
    sessionEntryByName, bindEntryToSession, applySelectionToken, applySelectionDialogName,
    confirmSelectionReplace, createTokenFromSelection,
  };
}
