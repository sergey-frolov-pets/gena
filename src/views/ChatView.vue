<script setup lang="ts">
/**
 * Чат Gena. Разметка и стили — порт `AiChatPanel` из code2graph
 * (toolbar → stage с пузырями → dock с композером), данные и транспорт — Gena.
 * Голос: диктовка (Web Speech) и озвучка ответов (Speech Synthesis).
 */
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch, watchEffect } from "vue";
import {
  activeProjectId,
  activeServerId,
  activeSessionId,
  agents,
  appendMessage,
  assignSessionAgent,
  stampUnownedReplies,
  clearMessages,
  createSession,
  deleteMessagesFrom,
  editMessage,
  getAgentKey,
  loadMessages,
  loadSessions,
  messages,
  setActiveProject,
  setActiveServer,
  setSessionTags,
  removeMessage,
  removeMessageByServerId,
  removeSession,
  renameSession,
  sessions,
  sessionsLoaded,
  setSessionTokenMode,
  setSessionTokenView,
  setSessionTokenAlias,
  setSessionPrivacyIgnoredForms,
  ackTokenSend,
} from "@/lib/app/store";
import { publishBusySessions } from "@/lib/chat/busy-sessions";
import { newId } from "@/shared/id";
import { shouldOpenLastSession } from "@/domain/session-open";
import { SEARCH_FOCUS_RETRY_LIMIT, SEARCH_FOCUS_RETRY_MS } from "@/domain/messenger/search";
import { shouldContinueAutonomous } from "@/domain/messenger/autonomous";
import { ROLE_AUTONOMOUS } from "@/domain/messenger/member";
import { draftProjectId } from "@/domain/draft-session";
import { collectTags } from "@/lib/session/session-tags";
import { composerButtonsSignature } from "@/domain/composerLayout";
import { quickPanelMaxHeight } from "@/domain/quick-panel";
import { useComposer } from "@/ui/composables/useComposer";
import { provideChatComposerGeom } from "@/ui/composables/chatComposerGeom";
import { useComposerKeys, useEscapeKey } from "@/ui/composables/useKeyboard";
import { usePrivacyGuard } from "@/ui/composables/usePrivacyGuard";
import { useDraftStorage } from "@/ui/composables/useDraftStorage";
import { useConnection } from "@/ui/composables/useConnection";
import { useFeedSelection } from "@/ui/composables/useFeedSelection";
import { useExport } from "@/ui/composables/useExport";
import { useFieldPick } from "@/ui/composables/useFieldPick";
import { useFeedMeta } from "@/ui/composables/useFeedMeta";
import { autoTokenIdsOfSession } from "@/domain/privacy/gc";
import { composerHitAtCaret } from "@/domain/privacy/session-findings";
import { useViewport } from "@/ui/composables/useViewport";
import { useNotificationsState } from "@/ui/composables/useNotificationsState";
import { provideChatState } from "@/ui/composables/useChatState";
import type { ChatComposerState } from "@/ui/components/chatComposerState";
import { notifyAnswer } from "@/lib/ui/notifications";
import { tokenAtCaret, type FieldPick } from "@/lib/tokens/field-pick";
import AppFooter from "@/components/AppFooter.vue";
import ChatComposer from "@/ui/components/ChatComposer.vue";
import { useRoomMentions } from "@/views/chat/useRoomMentions";
import {
  addressedModel,
  mentionedModel,
  type MentionTarget,
} from "@/domain/messenger/mentions";
import { contactKindOf } from "@/domain/messenger/roster";
import { preparePersonMessage } from "@/application/person-message";
import { peopleMessagesToAdd } from "@/application/people-sync";
import { tokenErrorText } from "@/domain/tokens/errorText";
import TokenSheet from "@/components/TokenSheet.vue";
import SessionTabs from "@/components/SessionTabs.vue";
import ChatToolbar from "@/ui/components/ChatToolbar.vue";
import { nextQueueSpeaker, parseWorkflowScript } from "@/domain/messenger/channel-roles";
import { consumeCreateIntent } from "@/lib/chat/create-intent";
import { channelBlock, memberCapOf } from "@/domain/messenger/channel-gate";
import ServerSheet from "@/ui/components/ServerSheet.vue";

import SessionTagsDialog from "@/components/SessionTagsDialog.vue";
import SessionQueue from "@/components/SessionQueue.vue";
import MessageFeed from "@/ui/components/MessageFeed.vue";
import AttachmentTray from "@/components/AttachmentTray.vue";
import ContextTray from "@/components/ContextTray.vue";
import ContextPicker from "@/components/ContextPicker.vue";
import { makeChip, type ContextChip } from "@/lib/context/context-bridge";
import {
  createProject,
  projectWithMessages,
  removeProject,
  saveProjectSummary,
  saveSessionSummary,
  syncProjectToServer,
} from "@/lib/project/projects";
import { summaryIsFresh, summarizeProject, summarizeSession } from "@/lib/context/summary";
import { projectPreambleParts } from "@/lib/project/project-preamble";
import { saveMessageAsArtifact, sourceMessagesFor } from "@/lib/app/artifacts";
import { clientFor } from "@/lib/server/gena-server";
import { projectScope } from "@/lib/project/project-scope";
import { listenToAgent, sendToAgent, type TransportAttachment } from "@/lib/agent/agent-client";
import { cancelAgentTurn } from "@/lib/agent/agent-client";
import { describeError } from "@/lib/app/errors";
import { markdownLabels, mdHtml } from "@/lib/markdown/chat-markdown";
import type { Project } from "@/storage/types";
import { toCsv, toTsv, xlsxBlob } from "@/domain/table-file";
import { hasOpenSlot } from "@/lib/agent/model-fallback";
import { canCall, getCallCount, recordCall } from "@/storage/usage";
import { getProject, listMessages, listProjects, listServers, putMessage, putSession } from "@/storage/db";
import {
  createServerSession,
  serverSyncError,
  setSessionContinuation,
} from "@/lib/server/server-sessions";
import type { ServerSession } from "@/lib/server/gena-server";
import type { ArtifactSource, SourceMessage } from "@/domain/artifact";
import { useLocale } from "@/i18n";
import {
  dictationAvailable,
  dictationError,
  dictationListening,
  stopDictation,
  toggleDictation,
} from "@/lib/ui/dictation";
import {
  autoSpeak,
  setAutoSpeak,
  setSpeechRate,
  speak,
  speakParts,
  speakingId,
  stopSpeaking,
  speechAvailable,
  speechRate,
  toggleSpeech,
} from "@/lib/ui/speech";
import type { Agent, Message, MessageAttachment, Session } from "@/storage/types";
import {
  attachmentFromBlobUrl,
  fetchMediaBlob,
  fileAttachmentFromIncoming,
} from "@/lib/app/media";
import { planResume, type PendingTurn } from "@/domain/turn/resume";
import type { RestoredQueue } from "@/domain/queue";
import { formatClock, formatDuration } from "@/shared/time";
import { capabilitiesOf } from "@/infrastructure/transports";
import { createTurnRunner } from "@/application/turn-runner";
import { createPendingTurns } from "@/application/pending-turns";
import { useSessionTabs } from "@/composables/useSessionTabs";
import { tabAfterClose } from "@/domain/turn/tabs";
import { useLiveTurns } from "@/composables/useLiveTurns";
import {
  AGENT_STORAGE_KEY,
  declinedKey,
  draftKey,
  readStoredText,
  writeStoredText,
} from "@/domain/turn/draft";
import {
  entriesForSession,
  loadTokens,
  nextFreeTokenName,
  removeTokens,
  replaceValues,
  saveToken,
  saveTokens,
  tokenEntries,
  tokenEntryByName,
  tokensLoaded,
  TokenError,
  type TokenEntry,
} from "@/lib/tokens/registry";
import { formatToken, normalizeTokenForms, parseTokens, tokenNameKey } from "@/domain/token/format";
import { repairTokens } from "@/domain/token/repair";
import { findSelectionEntry } from "@/domain/token/selection";
import { restoreRemovedTokenNames } from "@/domain/privacy/restore-removed";
import {
  assignForms,
  forgetForms,
  formAt,
  formLookup,
  formsOf,
  lookupForm,
  keepForms,
  keptForms,
  preferForms,
  rememberForm,
} from "@/lib/tokens/forms";
import {
  draftOffsetForVisible,
  visibleOffsetForDraft,
  visibleText,
} from "@/lib/tokens/display";
import { contextForms, restoreValuesWithCase } from "@/lib/tokens/context-case";
import { tokenModeActive } from "@/lib/tokens/mode-intent";
import { agentRequiresTokens } from "@/lib/tokens/agent-lock";
import { canAutoSend, type VoiceSendState } from "@/lib/tokens/voice-send";
import { loadMorph } from "@/lib/tokens/morph/service";
import { forAgent, tokensReady } from "@/lib/tokens/outgoing";
import { uncheckableFiles } from "@/lib/tokens/safe-document";
import { historyFor, visibleHistory } from "@/application/history";
import ConfirmModal from "@/components/ConfirmModal.vue";
import { useDialogDictionary } from "@/views/chat/useDialogDictionary";
import PrivacyComposerChrome from "@/ui/components/PrivacyComposerChrome.vue";
import SendPrivacyConfirm from "@/ui/components/SendPrivacyConfirm.vue";
import ChatFeedSelection from "@/views/chat/ChatFeedSelection.vue";
import ChatSelectionBanner from "@/views/chat/ChatSelectionBanner.vue";
import { confirmPlainSend } from "@/lib/privacy/confirm-plain-send";
import { takeProjectSettingsRequest } from "@/lib/messenger/project-settings-request";
import { useAttachments } from "@/views/chat/useAttachments";
import { useProjects } from "@/views/chat/useProjects";
import { useChatFeed } from "@/views/chat/useChatFeed";
import { useChatQueue } from "@/views/chat/useChatQueue";
import { useChatSend, type ComposerPayload } from "@/views/chat/useChatSend";
import { formatBytes, MAX_DOCUMENT_BYTES } from "@/domain/documents";
import {
  RESUME_LISTEN_MAX_MS,
  RESUME_LISTEN_MS,
  useTurnListen,
} from "@/views/chat/useTurnListen";
import { useChatExchange } from "@/views/chat/useChatExchange";
import { useServerSessions } from "@/views/chat/useServerSessions";
/** Модалка проекта грузится по первому открытию: в основном бандле ей нечего делать. */
const ProjectModal = defineAsyncComponent(() => import("@/components/ProjectModal.vue"));
const SourceSessionView = defineAsyncComponent(() => import("@/components/SourceSessionView.vue"));
import DocumentViewer from "@/components/DocumentViewer.vue";
import SessionNameModal from "@/components/SessionNameModal.vue";
import TextModal from "@/components/TextModal.vue";
import SummaryModal from "@/components/SummaryModal.vue";
import { agentId } from "@/lib/agent/active-agent";
import { reportAgentUse } from "@/analytics/usage";
import { useChatTokens } from "@/views/chat/useChatTokens";

/**
 * Открытый диалог. Объявлен в самом начале намеренно: панель приватности и
 * другие composables зовут `isTokenSession(activeSession)` из своих watcher'ов
 * ещё до конца setup, и ниже по файлу это давало TDZ
 * «Cannot access 'activeSession' before initialization» в консоли.
 */
const activeSession = computed<Session | undefined>(() =>
  sessions.value.find((s) => s.id === activeSessionId.value),
);

const { t } = useLocale();
const draft = ref("");
const error = ref("");
const notice = ref("");
/**
 * Ошибки фоновых диалогов: показываем, только когда человек откроет этот диалог,
 * иначе чужой сбой всплывал бы поверх открытого чата.
 */
const sessionErrors = ref<Record<string, string>>({});

function setSessionError(sessionId: string, text: string): void {
  if (!text) {
    if (!sessionErrors.value[sessionId]) return;
    const rest = { ...sessionErrors.value };
    delete rest[sessionId];
    sessionErrors.value = rest;
    return;
  }
  sessionErrors.value = { ...sessionErrors.value, [sessionId]: text };
}

/** Ошибка открытого диалога: общая (действие пользователя) или своя у сессии. */
const errorText = computed(
  () => error.value || sessionErrors.value[activeSessionId.value ?? ""] || "",
);
/** Таймер автоскрытия строки статуса — плашка не должна висеть как ошибка. */
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

/** Показать строку статуса (служебная плашка сервера, а не ошибка). */
function showNotice(text: string, ttl = 12_000): void {
  notice.value = text;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    noticeTimer = null;
    if (notice.value === text) notice.value = "";
  }, ttl);
}
/**
 * Защищённый режим: справочник подстановок работает всегда, а флаг диалога
 * решает только одно — в каком виде история лежит на диске.
 *
 * Настоящие значения не уходят агенту ни при каком флаге: отправляемый
 * текст и контекст проходят через `lib/tokens/outgoing.ts`.
 */

/**
 * Намерение «новый диалог в защищённом режиме»: записи ещё нет, а выключатель
 * уже должен работать. Переносится в сессию при её создании.
 */
const pendingTokenMode = ref(false);

/**
 * Вид ленты до создания записи: в «Новом диалоге» переключатель
 * «токены ⇄ значения» тоже должен работать. Переносится в сессию при отправке.
 */
const pendingTokenView = ref<"values" | "tokens">("values");

/**
 * Подключение агента, у которого включён «Только защищённый режим».
 * Смотрим запись диалога, если он открыт: у сессии может быть свой агент.
 */
const agentTokenOnly = computed<boolean>(() => {
  const session = sessions.value.find((item) => item.id === activeSessionId.value);
  const id = session?.agentId ?? agentId.value;
  return agentRequiresTokens(agents.value.find((item) => item.id === id));
});

/**
 * Диалог в защищённом режиме: флаг записи, намерение для нового диалога
 * или требование подключения («только защищённый режим» у агента).
 */
function isTokenSession(session?: Session | null): boolean {
  if (agentTokenOnly.value) return true;
  return tokenModeActive(session, pendingTokenMode.value);
}

// Настройки уведомлений: тост о готовом ответе, когда вкладка не на виду.
// Политика — в `@/lib/notifications`, раздел настроек — в «Подключениях».
const { settings: noticeSettings, permission: noticePermission } = useNotificationsState();

/** Справочник нужен движку подстановки: читаем его до первого решения. */
async function ensureTokens(): Promise<void> {
  if (tokensLoaded.value) return;
  await loadTokens().catch(() => undefined);
}

/** Текст для истории: в защищённом режиме значения записываются токенами. */
function storedContent(text: string, session?: Session | null): string {
  if (!isTokenSession(session)) return text;
  // В историю диалога попадают только его токены и общие. Чужое значение
  // остаётся текстом: агенту его всё равно закроет forAgent при отправке.
  // Ответ модели мог исказить скобки или имя токена — сначала чиним запись.
  const names = [
    ...tokenEntries.value.map((entry) => entry.name),
    ...(session?.tokenAliases ?? []).map((alias) => alias.name),
  ];
  return replaceValues(repairTokens(text, names), undefined, entriesForSession(session?.id ?? null)).text;
}

/**
 * Что озвучивать. В защищённом режиме при показанных значениях голос читает
 * их, а не имена ⟦токенов⟧ — ту же строку, что человек видит в ленте.
 */
function spokenContent(text: string, messageId = ""): string {
  if (!isTokenSession(activeSession.value) || !viewValues.value) return text;
  return displayContent(text, messageId);
}

/** Что человек видит в ленте: значения (по умолчанию) или токены. */
function displayContent(text: string, messageId = ""): string {
  // В ленте исходной формы под рукой нет — подбираем падеж по предлогу
  // перед токеном: «о ⟦вклад⟧» → «о вкладе», а не «о вклад».
  // Выбранное в облачке написание важнее падежа: человек явно его поставил.
  if (!viewValues.value) return text;
  const bag = messageForms.value[messageId];
  if (!bag) return restoreValuesWithCase(text, dialogTokenLookup);
  return visibleText(text, true, (name, index) => {
    const chosen = bag[`${name.toLocaleLowerCase()}#${index}`];
    return chosen && chosen.trim() ? chosen : restoreValuesWithCase(`⟦${name}⟧`, dialogTokenLookup);
  }, dialogTokenLookup);
}


/** Открыть выезжающую таблицу соответствий прямо в чате. */
function openDictionary(): void {
  tokenPickOpen.value = false;
  tokenSheetOpen.value = true;
}

/** Полный справочник — перенос файлом и морфологический словарь (дополнение). */
function openTokensTab(): void {
  emit("open-tokens");
}

/**
 * Удалили соответствия в таблице: вернуть значения вместо `⟦имя⟧`
 * в черновике и ленте, снять подсветку этих токенов.
 */
async function onTokensRemovedFromSheet(removed: TokenEntry[]): Promise<void> {
  if (!removed.length) return;
  const byKey = new Map(
    removed.map((entry) => [tokenNameKey(entry.name), entry] as const).filter(([key]) => Boolean(key)),
  );
  if (byKey.size === 0) return;

  const nextDraft = restoreRemovedTokenNames(draft.value, removed, (name, index) =>
    formAt(tokenForms, name, index),
  );
  if (nextDraft !== draft.value) {
    draft.value = nextDraft;
    for (const entry of removed) forgetForms(tokenForms, entry.name);
    touchForms();
    syncComposerField();
  } else {
    for (const entry of removed) forgetForms(tokenForms, entry.name);
    touchForms();
  }

  forgetRemovedNames(removed.map((entry) => entry.name));

  for (const message of messages.value) {
    const bag = messageForms.value[message.id];
    const next = restoreRemovedTokenNames(message.content ?? "", removed, (name, index) => {
      const form = bag?.[`${name.toLocaleLowerCase()}#${index}`];
      return form && form.trim() ? form : null;
    });
    if (next !== (message.content ?? "")) {
      await editMessage(message.id, next);
      if (bag) {
        const cleaned = { ...bag };
        for (const entry of removed) {
          const prefix = `${entry.name.toLocaleLowerCase()}#`;
          for (const key of Object.keys(cleaned)) {
            if (key.startsWith(prefix) || key.startsWith(`${tokenNameKey(entry.name)}#`)) {
              delete cleaned[key];
            }
          }
        }
        messageForms.value = { ...messageForms.value, [message.id]: cleaned };
      }
    }
  }
}

/* ── Подтверждение отправки и действия с выделением ───────────────────── */

/** Первая отправка в токеновом диалоге ждёт подтверждения. */
const pendingTokenSend = ref(false);
/** Подтверждение, данное на экране нового диалога: переносим в запись при создании. */
let pendingTokenSendAck = false;
/** Большой файл ждёт согласия на нарезку; resolve закрывает промис confirm/cancel. */
const chunkConfirm = ref<null | { name: string; size: number; parts: number; count: number }>(null);
let chunkConfirmResolve: ((ok: boolean) => void) | null = null;
const chunkConfirmMessage = computed(() => {
  const c = chunkConfirm.value;
  if (!c) return "";
  return c.count > 1
    ? t("chat.chunkConfirm.many", { count: c.count, size: formatBytes(c.size), parts: c.parts })
    : t("chat.chunkConfirm.one", { name: c.name, size: formatBytes(c.size), parts: c.parts });
});
const {
  pendingSessionTokenIds,
  pendingAliases,
  scopeForNewToken,
  noteSessionToken,
  nameSuggestions,
  nameSuggestionGroups,
  sessionEntries,
  visibleTokenNames,
  isAutoToken,
  isSharedToken,
  dialogTokenLookup,
  dialogTokenLinks,
  commitDialogName,
} = useDialogDictionary({
  sessionId: () => activeSessionId.value,
  sessions: () => sessions.value,
  messages: () => messages.value,
  draft: () => draft.value,
  entries: () => tokenEntries.value,
  allNames: () => tokenNames.value,
  tokenEntryByName,
  setSessionTokenAlias,
  setError: (text) => {
    error.value = text;
  },
  t: (key) => t(key as Parameters<typeof t>[0]),
});

// Токен-подсистема целиком живёт в useChatTokens (срез 7e, поведение не менялось).
const {
  tokenLockOpen, tokenLockText, tokenSheetOpen, tokenPickOpen, tokenNames,
  tokenTrigger, tokenPickNames, tokenPickVisible, toggleTokenPick, leaveTokenMode, 
  isPointerDown, onComposerPointerDown, onComposerPointerUp, onComposerSelectSoon, onComposerRelease, hideTokenPicks,
  onDocSelectionChange, dismissSelection, disposeSelectionGesture, toVisibleOffset, insertTokenName, onComposerInput,
  messageForms, markedContent, tokenForms, touchForms, spellingsOf, declinedEntries,
  refusedOffers, offerKey, offerSpans, highlightParts, chatPick, chatPickAnchor,
  chatPickBox, chatSpellings, placeChatPick, scheduleChatPickPlace, openChatMark, applyChatToken,
  applyChatSpelling, dismissChatPick, occurrenceList, occurrenceIndex,
  occurrenceNeedle, occurrenceToken, occurrenceMessageId, occurrencePicking, occurrenceTotal,
  occurrenceBlockedHint, plainOccurrenceCount, refreshOccurrences, finishOccurrences,
  stepOccurrence, selectionRange, selectionName, selectionCaseSensitive, selectionShared,
  selectionSource, selectionConfirm, selectionForcedNew, selectionMatch, selectionAlreadyToken, selectionBanner,
  bannerFragment, bannerToken, bannerScope, clearSelection, pendingReplaceAll, pendingReplaceAllCount,
  tokenSessionNow, askReplaceAll, cancelReplaceAll, replaceAllOccurrences, onReplaceClick, 
  sessionEntryByName, bindEntryToSession, applySelectionDialogName, confirmSelectionReplace, createTokenFromSelection,
} = useChatTokens({
  activeSession, agentTokenOnly, busy: { get value() { return busy.value; } },
  clearFeedSelection: (...args: any[]) => (clearFeedSelection as any)(...args), commitDialogName, compact: { get value() { return compact.value; } },
  composerEl: { get value() { return composerEl.value; } }, composerField: { get value() { return composerField.value; } }, composerMeasuring: { get value() { return composerMeasuring.value; } },
  composerOpen: { get value() { return composerOpen.value; }, set value(v) { composerOpen.value = v; } }, dialogTokenLinks, dialogTokenLookup,
  dismissFieldPick: (...args: any[]) => (dismissFieldPick as any)(...args), displayContent, displayValues: { get value() { return displayValues.value; } },
  draft, ensureTokens, error,
  holdVoiceSend: (...args: any[]) => (holdVoiceSend as any)(...args), isAutoToken, isSharedToken,
  isTokenSession, keyboardBottom: { get value() { return keyboardBottom.value; } }, noteSessionToken,
  notice, onComposerSelect: (...args: any[]) => (onComposerSelect as any)(...args), onFeedSelectSoon: (...args: any[]) => (onFeedSelectSoon as any)(...args),
  pendingTokenMode, pendingTokenSend, privacyFindText: { get value() { return privacyFindText.value; } },
  privacyHighlightFindings: { get value() { return privacyHighlightFindings.value; } }, scopeForNewToken, sessionEntries,
  setDraftFromField, showNotice, syncComposerField: (...args: any[]) => (syncComposerField as any)(...args),
  t, visibleTokenNames,
});


/**
 * Жест по выделению: палец, таймеры, закрытие плашек.
 *
 * Механика — в `useSelectionGesture`. Что считать выделением, решает
 * `onComposerSelect` ниже: он смотрит в черновик и справочник.
 */

/**
 * Поле ввода в режиме токенов: черновик, каретка, вставка `⟦имя⟧`.
 *
 * Зависимости — геттерами: поле, `composerField` и ширина панели объявлены
 * ниже по файлу, и прямая ссылка на них поймала бы TDZ.
 */

/**
 * «Другой» в облачке: выделение поставили мы сами, и плашка должна открыться
 * карточкой нового токена, а не подтверждением знакомого значения. Держим
 * диапазон, а не флаг: браузер пришлёт своё событие select на то же выделение.
 */
let otherPickRange: { start: number; end: number } | null = null;
let otherPickTimer: ReturnType<typeof setTimeout> | null = null;

function onComposerSelect(): void {
  // Вхождение выбрано программно стрелкой плашки — серию не сбрасываем.
  // Замер высоты тоже двигает выделение сам и не должен закрывать плашку.
  if (occurrencePicking.value || composerMeasuring.value) return;
  if (!isTokenSession(activeSession.value)) {
    clearComposerPick();
    return;
  }
  const el = composerEl.value;
  if (!el) {
    clearSelection();
    finishOccurrences();
    return;
  }
  const startVisible = el.selectionStart ?? 0;
  const endVisible = el.selectionEnd ?? 0;
  if (endVisible <= startVisible) {
    pickAtCaret(startVisible);
    return;
  }
  pickSelectedRange(startVisible, endVisible);
}

/** Поле-пик сброшен целиком: выделение, серия вхождений, облачко. */
function clearComposerPick(): void {
  clearSelection();
  finishOccurrences();
  fieldPick.value = null;
  fieldPickAnchor.value = null;
}

/**
 * Тап без выделения: что под пальцем — токен, значение или ПД?
 * Автоподсветка важнее справочника: синее подсвечено именно для решения.
 */
function pickAtCaret(caretVisible: number): void {
  // Тап без выделения — «Другой» больше не ждём.
  otherPickRange = null;
  // Жест ещё не закончен: маркеры выделения двигаются после pointerup.
  if (isPointerDown()) return;
  // Выделения нет — закрываем серию только если плашка и была про серию.
  if (occurrenceTotal.value === 0) clearSelection();
  const caret = draftOffsetForVisible(
    draft.value,
    caretVisible,
    displayValues.value,
    formLookup(tokenForms),
    dialogTokenLookup,
  );
  // Тап по подсветке → панель имени (каретка часто стоит сразу после слова).
  const hit = composerHitAtCaret(privacyHits.value, caret);
  if (hit) {
    selectHit(hit.id);
    fieldPick.value = null;
    fieldPickAnchor.value = null;
    return;
  }
  void pickComposerFragment();
}

/** Фрагмент черновика под видимым выделением, без краевых пробелов. */
function composerSelectionRange(
  startVisible: number,
  endVisible: number,
): { start: number; end: number; text: string } {
  const forms = formLookup(tokenForms);
  let from = draftOffsetForVisible(draft.value, startVisible, displayValues.value, forms, dialogTokenLookup);
  let to = draftOffsetForVisible(draft.value, endVisible, displayValues.value, forms, dialogTokenLookup);
  // Конец видимого токена в черновике на символ короче: так каретка не
  // захватывает следующий знак. Выделение всего слова — это весь ⟦токен⟧.
  if (displayValues.value && endVisible > startVisible) {
    const token = tokenAtCaret(draft.value, Math.min(from, to));
    if (token) {
      const visStart = visibleOffsetForDraft(draft.value, token.start, true, forms, dialogTokenLookup);
      const visEnd = visibleOffsetForDraft(draft.value, token.end, true, forms, dialogTokenLookup);
      if (startVisible === visStart && endVisible === visEnd) {
        from = token.start;
        to = token.end;
      }
    }
  }
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  // Края из пробелов и перевода строки не входят во фрагмент: иначе выделение
  // имени захватывает строку ниже и подсветка садится не на имя.
  const rawSlice = draft.value.slice(lo, hi);
  const lead = rawSlice.length - rawSlice.trimStart().length;
  const trail = rawSlice.length - rawSlice.trimEnd().length;
  const start = lo + lead;
  const end = hi - trail;
  return { start, end, text: draft.value.slice(start, end) };
}

/** Выделенный текст так, как его видит человек: в режиме значений — значения. */
function visibleSelectionText(start: number, end: number, text: string): string {
  if (!displayValues.value) return text;
  const forms = formLookup(tokenForms);
  const left = visibleOffsetForDraft(draft.value, start, true, forms, dialogTokenLookup);
  const right = visibleOffsetForDraft(draft.value, end, true, forms, dialogTokenLookup);
  const shown = visibleText(draft.value, true, forms, dialogTokenLookup);
  return shown.slice(Math.min(left, right), Math.max(left, right));
}

/** Выделение → панель имени, карточка «Другого» или серия вхождений. */
function pickSelectedRange(startVisible: number, endVisible: number): void {
  const { start, end, text } = composerSelectionRange(startVisible, endVisible);
  // «Другой»: этот же фрагмент, но имя человек придумает сам.
  const other =
    otherPickRange !== null && otherPickRange.start === start && otherPickRange.end === end;
  // Выделение по находке щита / ручная пометка → панель имени.
  if (!other && text.length >= 1) {
    const exact = privacyHits.value.find(
      (item) =>
        item.source === "composer" &&
        item.status !== "tokenized" &&
        item.start === start &&
        item.end === end,
    );
    if (exact) {
      selectHit(exact.id);
      clearSelection();
      finishOccurrences();
      return;
    }
  }

  // Жёлтое offer-значение ведём в ту же панель имени (не в старое облачко).
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  if (text.length < 2) {
    clearSelection();
    return;
  }
  void ensureTokens();
  const known = other ? undefined : findSelectionEntry(text, declinedEntries.value);
  const visibleSelected = visibleSelectionText(start, end, text);

  // Выделен сам токен (в т.ч. в режиме значений) → снять токенизацию в панели.
  // В режиме «токены» visibleSelected = ⟦имя⟧ — в displayValue не годится.
  if (!other && known && text.trim() === formatToken(known.name)) {
    const shownValue =
      displayValues.value && visibleSelected && visibleSelected !== text
        ? visibleSelected
        : known.value;
    pickManual({ start, end, text, displayValue: shownValue });
    clearSelection();
    finishOccurrences();
    return;
  }

  // Нет записи в справочнике — ручная пометка для панели имени (щит).
  if (!other && !known) {
    pickManual({ start, end, text, displayValue: visibleSelected });
    clearSelection();
    finishOccurrences();
    return;
  }
  // Известное значение справочника ещё открытым текстом — тоже в панель имени.
  if (!other && known) {
    pickManual({
      start,
      end,
      text,
      displayValue: visibleSelected || text,
      suggestedName: known.name,
    });
    clearSelection();
    finishOccurrences();
    return;
  }
  openSelectionForRename({ start, end, text, known, other });
}

/** Плашка имени и серия вхождений для выделенного фрагмента. */
function openSelectionForRename(args: {
  start: number;
  end: number;
  text: string;
  known: { name: string } | null | undefined;
  other: boolean;
}): void {
  const { start, end, text, known, other } = args;
  selectionRange.value = { start, end, text };
  if (other) {
    // «Другой»: карточка нового токена для этого же фрагмента.
    selectionForcedNew.value = text;
    selectionName.value = "";
  } else if (selectionSource.value !== text) {
    selectionName.value = "";
  }
  if (!other) selectionForcedNew.value = null;
  selectionSource.value = text;
  selectionConfirm.value = null;

  // Вхождения того же фрагмента: поле ввода и сообщения открытого диалога.
  // Только счёт — текущее вхождение не подсвечиваем, выделение сделал человек.
  if (occurrenceNeedle.value && occurrenceNeedle.value !== text) finishOccurrences();
  occurrenceNeedle.value = text;
  occurrenceToken.value = known?.name ?? "";
  refreshOccurrences(0, false);
  // Плашка заменяет выделенное вхождение, а не первое в тексте.
  const at = occurrenceList.value.findIndex(
    (item) => item.scope === "draft" && item.start >= start && item.end <= end,
  );
  if (at >= 0) occurrenceIndex.value = at;
}


/* ── Вхождения значения: стрелки и «Заменить все» ─────────────────────── */
// Сменили диалог — серия замен и плашка ленты относились к прежнему.
watch(activeSessionId, () => {
  finishOccurrences();
  clearFeedSelection();
});

/**
 * Серия замен вхождений: шаг по плашке, «Заменить все N» с подтверждением.
 *
 * Зависимости — ссылками и геттерами: `selectionMatch` объявлен выше,
 * `applySelectionToken` — в `useSelectionToken` ниже, вызывается позже.
 */

/**
 * Токен из выделения: вставить готовый, завести новый, дать имя этому диалогу.
 *
 * Зависимости — ссылками и геттерами: поле и `syncComposerField` объявлены
 * ниже по файлу, прямая ссылка поймала бы TDZ.
 */

/** Подтверждение первой отправки: дальше диалог помнит решение. */
async function confirmTokenSend(): Promise<void> {
  const id = activeSessionId.value;
  pendingTokenSend.value = false;
  // Новый диалог ещё не создан: пометку «подтверждал» ставим внутри dispatch,
  // сразу после создания записи, — иначе подтверждение терялось.
  if (id) {
    await ackTokenSend(id);
  } else {
    pendingTokenSendAck = true;
  }
  await sendNow();
}

function cancelTokenSend(): void {
  pendingTokenSend.value = false;
  pendingTokenSendAck = false;
}

/** Сколько вызовов сделано сегодня у выбранного агента. */
const usedToday = ref(0);
/** Последний отправленный текст — для кнопки «Повторить». */
const lastText = ref("");
/**
 * Показывать в ленте значения вместо токенов. Решение хранится на диалог:
 * в одном удобно читать значения, в другом — видеть ровно то, что у агента.
 */
const viewValues = computed<boolean>({
  get: () => {
    const session = sessions.value.find((item) => item.id === activeSessionId.value);
    // Записи ещё нет («Новый диалог») — вид берём из намерения, иначе кнопка
    // «Показать токены» нажималась бы в пустоту.
    if (!session) return pendingTokenView.value !== "tokens";
    return session.tokenView !== "tokens";
  },
  set: (value) => {
    const id = activeSessionId.value;
    const session = sessions.value.find((item) => item.id === id);
    const next: "values" | "tokens" = value ? "values" : "tokens";
    if (!id) {
      // Записывать некуда — запоминаем выбор, он уйдёт в сессию при отправке.
      if (isTokenSession(session)) pendingTokenView.value = next;
      return;
    }
    if (!isTokenSession(session)) return;
    void setSessionTokenView(id, next);
  },
});

/**
 * Поле ввода показывает то же, что и лента: значения или токены.
 *
 * Черновик при этом всегда хранит токены: он уходит в localStorage, в очередь
 * реплик и в историю — значениям там не место. Перекодируем на входе и выходе
 * поля, поэтому все операции с текстом (замены, вхождения, ⟦подсказки⟧) видят
 * один и тот же черновик независимо от того, что человек читает на экране.
 */
const displayValues = computed(() => isTokenSession(activeSession.value) && viewValues.value);

/** Поле прокрутилось: подложку ставим на место. */
function onComposerScroll(): void {
  syncMarksScroll();
}

/* ── Тап по полю: токен ⇄ значение прямо в поле ввода ─────────────────── */

/**
 * Что нашли под пальцем в поле ввода.
 *
 * На телефоне тап не создаёт выделения, поэтому плашка выделения молчит.
 * Ткнул в ⟦имя⟧ или в сумму — над самим словом появляется облачко со второй
 * стороной (токен или исходное значение) и крестиком справа от него.
 */
const {
  fieldPick,
  fieldPickAnchor,
  fieldPickEl,
  fieldSpellings,
  pickComposerFragment,
  placeFieldPick,
  applyFieldPick,
  applyFieldSpelling,
  dismissFieldPick,
  closeFieldPick,
  otherFieldPick,
} = useFieldPick({
  draft,
  tokenSession: () => isTokenSession(activeSession.value),
  composerEl: () => composerEl.value,
  hasTokens: () => tokenEntries.value.length > 0,
  ensureTokens,
  entries: () => declinedEntries.value,
  refused: refusedOffers,
  offerKey,
  visibleOffset: (offset) =>
    visibleOffsetForDraft(
      draft.value,
      offset,
      displayValues.value,
      formLookup(tokenForms),
      dialogTokenLookup,
    ),
  draftOffset: (visible) =>
    draftOffsetForVisible(
      draft.value,
      visible,
      displayValues.value,
      formLookup(tokenForms),
      dialogTokenLookup,
    ),
  forms: {
    lookup: (name, at) => lookupForm(tokenForms, draft.value, name, at),
    remember: (name, at, text) => {
      rememberForm(tokenForms, draft.value, name, at, text);
      touchForms();
    },
  },
  compact: () => compact.value,
  spellings: (name) => spellingsOf(name),
  onApplied: (caret) => {
    syncComposerField();
    const area = composerEl.value;
    if (!area) return;
    const pos = toVisibleOffset(draft.value, caret);
    area.focus();
    area.setSelectionRange(pos, pos);
    void autoGrow();
  },
  onRedraw: () => syncComposerField(),
  onOther: (pick) => fieldPickOther(pick),
});

/** Плашка выделения: фокус в поле имени после «Другого». */
const selectionBannerEl = ref<{ focusName(): void } | null>(null);

/**
 * «Другой» в облачке: предложенное имя не подходит.
 *
 * Выделяем в поле весь подсвеченный фрагмент (не одно слово) и открываем
 * плашку карточкой нового токена — имя человек вводит сам.
 */
function fieldPickOther(pick: FieldPick): void {
  const area = composerEl.value;
  if (!area) {
    otherPickRange = null;
    return;
  }
  const start = toVisibleOffset(draft.value, pick.start);
  const end = toVisibleOffset(draft.value, pick.end);
  otherPickRange = { start: pick.start, end: pick.end };
  if (otherPickTimer) clearTimeout(otherPickTimer);
  otherPickTimer = setTimeout(() => {
    otherPickRange = null;
    otherPickTimer = null;
  }, 600);
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  area.focus();
  area.setSelectionRange(start, end);
  onComposerSelect();
  void nextTick(() => {
    selectionBannerEl.value?.focusName();
  });
}

/**
 * Текст, который сейчас лежит в поле ввода.
 *
 * Поле привязано к этому ref, а не к черновику напрямую. В режиме значений
 * черновик хранит токены, а человек правит обычный текст: если перерисовывать
 * поле из черновика на каждый символ, перекодировка возвращала бы каноническое
 * написание значения — набранная буква пропадала, а каретка уезжала в конец.
 * Поэтому во время набора поле показывает ровно то, что набрано, а черновик
 * обновляется следом (токены на диске, значения на экране).
 */
const composerField = ref("");

/** Черновик изменился из самого поля — текст поля переписывать не нужно. */
let draftFromField = false;

/**
 * Черновик пришёл из самого поля.
 *
 * Флаг нужен наблюдателю `draft`: пока он поднят, поле не переписывается
 * каноническим написанием значения — иначе набранная буква пропадала бы.
 */
function setDraftFromField(text: string): void {
  draftFromField = true;
  draft.value = text;
  // Страховка: если наблюдатель не сработал, флаг не должен залипнуть.
  void nextTick(() => {
    draftFromField = false;
  });
}

/** Показать в поле актуальное представление черновика (значения или токены). */
function syncComposerField(): void {
  const next = visibleText(draft.value, displayValues.value, formLookup(tokenForms), dialogTokenLookup);
  if (next !== composerField.value) composerField.value = next;
}

/* ── Ходы по диалогам: у каждой сессии свой ход и своя очередь ─────────── */

const {
  turns,
  now: clockNow,
  turnOf,
  open: openTurn,
  patch: patchTurn,
  close: closeTurn,
  appendStream,
  dispose: disposeTurns,
} = useLiveTurns();

/** Подписи единиц длительности из словаря. */
const durationUnits = computed(() => ({
  h: t("chat.time.h"),
  m: t("chat.time.m"),
  s: t("chat.time.s"),
}));

/** Ход открытого диалога — по нему строится строка статуса и стоп-кнопка. */
const activeTurn = computed(() => turnOf(activeSessionId.value));
const busy = computed(() => activeTurn.value !== undefined);

/** Сколько идёт ответ открытого диалога — «7 с». */
const liveElapsed = computed(() => {
  const started = activeTurn.value?.startedAt;
  if (started === undefined) return "";
  return formatDuration(Math.max(0, clockNow.value - started), durationUnits.value);
});

/** Время работы агента в этом диалоге: плашка над полем ввода. */
const turnElapsed = computed(() => (busy.value ? liveElapsed.value : ""));

/** Контейнер сообщений — для автоскролла. */
const messagesEl = ref<HTMLElement | null>(null);
/** Обёртка контента: её рост (картинки, шаги) возвращает нас к низу. */
const feedEl = ref<InstanceType<typeof MessageFeed> | null>(null);
let threadObserver: ResizeObserver | null = null;
let composerObserver: ResizeObserver | null = null;
let composerWidth = 0;
/** Поле ввода — чтобы вернуть фокус после отправки. */
/** Переход в справочник из панели защищённого режима. */
const emit = defineEmits<{ (e: "open-tokens"): void; (e: "open-about"): void }>();

/** Оболочка открывает конкретный диалог или новый чат. Без пропа чат ведёт себя как раньше. */
const props = withDefaults(
  defineProps<{
    openSessionId?: string | null;
    startNew?: boolean;
    preferAgentId?: string | null;
    /** Смена ключа — оболочка снова открыла чат. Сам компонент при этом не пересоздаётся. */
    chatKey?: string;
    /** Комната проекта показывает чип проекта. Быстрый вопрос и чат — нет. */
    projectChrome?: boolean;
    /** Канал: перечень вовлечения и уже потраченные потолки. */
    /** Очередь ролей канала. Нет скрипта — ход выбирается как раньше. */
    channelWorkflow?: {
      seats: { roleId: string; roleName: string; memberIds: string[] }[];
      delegates: { personId: string; roleId: string; memberId: string }[];
      script: string;
      prompt: string;
    } | null;
    channelGate?: {
      engage: { memberId: string; limitTokens?: number; limitMoney?: number }[];
      roomCap: { tokens?: number; money?: number; calls?: number };
      spentRoom: { tokens: number; money: number; calls: number };
      spentByMember: Record<string, { tokens: number; money: number; calls: number }>;
      moneyUnknown: boolean;
      autonomousIds?: string[];
    } | null;
    /** Комната людей на сервере места. Нет поля — обычный чат с моделью. */
    peopleRoom?: { placeId: string; roomId: string } | null;
    /** Люди этой комнаты: их можно назвать через @. */
    mentionPeople?: { id: string; name: string }[];
    /** Модели комнаты людей. null — фильтр комнаты людей не действует. */
    roomModelIds?: string[] | null;
    /** Сообщение, к которому поиск просит прокрутить ленту. */
    focusMessageId?: string | null;
    /** Серверный id сообщения, если локальный id ещё не известен. */
    focusRemoteId?: string | null;
    /** Проект, чьи настройки оболочка просит открыть. */
    projectSettingsId?: string | null;
    /** Счётчик запросов настроек: одно и то же id можно открыть повторно. */
    projectSettingsRequest?: number;
    /** В мессенджере поле ввода остаётся открытым, в том числе на телефоне. */
    keepComposer?: boolean;
    /** Ложь, когда оболочка показала список: чат остаётся смонтированным, шапка чата — нет. */
    roomOpen?: boolean;
  }>(),
  {
    openSessionId: null,
    startNew: false,
    preferAgentId: null,
    chatKey: "",
    projectChrome: true,
    channelGate: null,
    channelWorkflow: null,
    peopleRoom: null,
    mentionPeople: () => [],
    roomModelIds: null,
    focusMessageId: null,
    focusRemoteId: null,
    projectSettingsId: null,
    projectSettingsRequest: 0,
    keepComposer: false,
    roomOpen: true,
  },
);

const composerGeom = useComposer({
  buttonsKey: () =>
    composerButtonsSignature({
      dictation: dictationAvailable.value,
      quick: quickReplies.value.length > 0,
      sending: busy.value,
      tall: composerTall.value,
      collapsible: composerCollapsible.value,
    }),
});
/** Поле ввода тянет за ручку высоты само — отдаём ему геометрию компонента. */
provideChatComposerGeom(composerGeom);

const {
  el: composerEl,
  boxEl: composerBoxEl,
  sideWidths: composerSideWidths,
  manualHeight: composerManualHeight,
  collapsed: composerCollapsed,
  isMeasuring: composerMeasuring,
  marksScroll,
  marksGutter,
  tall: composerTall,
  collapsible: composerCollapsible,
  layout: composerLayout,
  autoGrow,
  syncMarksScroll,
} = composerGeom;

// --- Щит ПД: разовая проверка, панель имени, nav, модалка send ---
const {
  hits: privacyHits,
  foundText: privacyFindText,
  highlightFindings: privacyHighlightFindings,
  openHitCount,
  activeHit,
  activeOpenIndex,
  activeHitId,
  panelName,
  panelValue,
  panelTokenized,
  chips: privacyChips,
  nameHints: privacyNameHints,
  confirmActive,
  activeMatchCount,
  ignoreActive,
  restoreActive,
  goNext,
  goPrev,
  pickManual,
  untokenizeActive,
  forgetRemovedNames,
  selectHit,
  prepareSendCheck,
  resetCheck: resetPrivacyCheck,
  collectAutoTokens,
} = usePrivacyGuard({
  t,
  draft,
  isTokenSession: () => isTokenSession(activeSession.value),
  activeSessionId: () => activeSessionId.value ?? null,
  session: () => activeSession.value,
  tokenEntries,
  messages,
  pendingSessionTokenIds,
  autoGrow,
  saveToken: async (input) => {
    try {
      return await saveToken(input);
    } catch (failure) {
      error.value =
        failure instanceof TokenError
          ? tokenErrorText(failure.code, t)
          : t("tokens.error.save_failed");
      return null;
    }
  },
  createAutoTokens: async (items) => {
    try {
      const created = await saveTokens(
        items.map((item) => ({
          name: item.name,
          value: item.value,
          type: item.type,
          source: "auto" as const,
          ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
          ...scopeForNewToken(false),
        })),
      );
      for (const entry of created) noteSessionToken(entry);
      return created;
    } catch (failure) {
      // Справочник не записался — текст не трогаем, иначе значение пропадёт.
      error.value = failure instanceof TokenError
        ? tokenErrorText(failure.code, t)
        : t("tokens.error.save_failed");
      return null;
    }
  },
  removeTokens,
  saveIgnoredForms: (id, hashes) => setSessionPrivacyIgnoredForms(id, hashes),
  historyText: () => messages.value.map((message) => message.content ?? "").join("\n"),
  tokenForms,
});


const privacySendOpen = ref(false);
const privacySendStep = ref<1 | 2>(1);

function cancelPrivacySend(): void {
  privacySendOpen.value = false;
  privacySendStep.value = 1;
  // Повторный скан уже положил хиты в foundText — активируем первую подсветку.
  const first = privacyHits.value.find(
    (hit) => hit.source === "composer" && hit.status === "open",
  );
  if (first) selectHit(first.id);
}

/** Поле живёт в ComposerField: отдаём его DOM-элемент замеру композера. */
const composerFieldRef = ref<{ el: HTMLTextAreaElement | null } | null>(null);
/** Панель кнопок живёт в ComposerPanel: её корень нужен замеру ширины. */
const composerPanelRef = ref<{ boxEl: HTMLElement | null } | null>(null);
watch(
  () => composerPanelRef.value?.boxEl ?? null,
  (value) => {
    composerBoxEl.value = value;
  },
  { flush: "post" },
);
watch(
  () => composerFieldRef.value?.el ?? null,
  (value) => {
    composerEl.value = value;
  },
  { immediate: true, flush: "post" },
);
watch(
  () => props.roomOpen,
  (open) => {
    if (open) return;
    composerEl.value?.blur();
  },
);
/** Шит истории диалогов (как в AiChatPanel). */
const historyOpen = ref(false);
/** Ссылка на перенос диалога в проект: заполняется после `useProjects`. */
let moveDialogToProjectRef:
  | ((payload: { sessionId: string; projectId: string | null }) => Promise<void>)
  | null = null;
/** Серверы Gena и серверные сессии: кнопка «＋» в шапке. */
const {
  servers,
  serverSessions,
  serverDialog,
  serverDialogBusy,
  serverDialogError,
  serverChoice,
  serverNotice,
  loadGenaServers,
  onServerChoice,
  newServerSession,
  openRemoteSession,
} = useServerSessions({
  activeSession: () => activeSession.value,
  agents,
  loadSessions,
  openSession,
  t,
  // Серверный проект создаётся выбором из шапки: копию сразу кладём в проект.
  moveDialogToProject: (payload) =>
    moveDialogToProjectRef ? moveDialogToProjectRef(payload) : Promise.resolve(),
  // «Сервер без проекта» — контекст нового диалога, а не мгновенная сессия.
  startServerDraft: (serverId) => {
    setActiveServer(serverId);
    newSession();
  },
});
/** Что только что скопировали — для галочки «Скопировано». */
const copiedId = ref("");

/* ── Вложения ─────────────────────────────────────────────────────────── */

/** Очередь картинок, документы, лайтбокс и окно документа — в композабле. */
const {
  pendingImages,
  pendingDocs,
  attachError,
  fileError,
  fileInput,
  lightbox,
  docViewer,
  docViewerLoading,
  docViewerError,
  supportsImages,
  docViewerLabels,
  docViewerHtml,
  pickImages,
  onFilesPicked,
  removeImage,
  removeDocument,
  clearPending,
  onPaste,
  onDrop,
  openAttachment,
  shareAttachment,
  closeDocViewer,
  downloadDocViewer,
  shareDocViewer,
  downloadAttachment,
} = useAttachments({
  activeAgent: () => activeAgent.value,
  autoGrow,
});

/* ── Черновик и незавершённый ход ─────────────────────────────────────── */

const { readText, writeText, saveDraftSoon, restoreDraft, flushDraft } = useDraftStorage({
  draft,
  activeSessionId: () => activeSessionId.value ?? null,
  activeProjectId: () => activeProjectId.value ?? null,
  autoGrow,
  draftKey,
  readStoredText,
  writeStoredText,
});

/** Уходим со страницы — забранная реплика возвращается в ленту, текст остаётся в поле. */
function restoreLiftOnHide(): void {
  if (lifted.value) lifted.value = null;
}

/** Незавершённые ходы: чтение и запись — целиком в application-хранилище. */
const pendingTurns = createPendingTurns({
  read: (key) => readText(key),
  write: (key, raw) => writeText(key, raw),
});

function rememberPendingTurn(turn: PendingTurn): void {
  pendingTurns.remember(turn);
}

function forgetPendingTurn(sessionId: string, text: string): void {
  pendingTurns.forget(sessionId, text);
}

/** Последний незавершённый ход этого диалога. */
function pendingTurnFor(sessionId: string): PendingTurn | null {
  return pendingTurns.forSession(sessionId);
}

/* ── Окно ввода на телефоне: по тапу, поверх чата ─────────────────────── */

const compact = ref(
  typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches,
);
const composerOpen = ref(props.keepComposer || !compact.value);
const composerForm = ref<HTMLFormElement | null>(null);

/* Низ ленты не должен уезжать под ввод: на телефоне док ложится поверх чата. */
const dockEl = ref<HTMLElement | null>(null);
/** Сколько места занял док-оверлей (px) — на столько поднимаем низ ленты. */
const dockSpace = ref(0);
let dockObserver: ResizeObserver | null = null;
let panelObserver: ResizeObserver | null = null;
let watchedPanels: Element[] = [];

/** Запас над доком, чтобы последняя строка не прилипала к полю ввода. */
const DOCK_CLEARANCE = 16;

/** Панели, которые висят над полем ввода: в высоту дока они не входят,
 *  поэтому их выступ над доком считаем отдельно. */
const OVERHANG_SELECTOR = [
  ".chat-panel__selection",
  ".chat-panel__tokenbar",
  ".chat-panel__token-row",
  ".chat-panel__token-pick",
  ".token-name-panel",
  /* Chrome держит panel+row: query находит и детей, и оболочку после выноса. */
  ".privacy-composer-chrome",
].join(",");

/** На сколько верхняя из плашек выступает над доком (px) — ровно столько
 *  ленты перекрыто, независимо от того, сколько плашек висит одновременно. */
function dockOverhang(): number {
  const root = dockEl.value;
  if (!root) return 0;
  const dockTop = root.getBoundingClientRect().top;
  let cover = 0;
  root.querySelectorAll(OVERHANG_SELECTOR).forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.height <= 0) return;
    cover = Math.max(cover, Math.round(dockTop - rect.top));
  });
  return cover > 0 ? cover : 0;
}

function watchOverhangPanels(): void {
  if (!panelObserver || !dockEl.value) return;
  const nodes = [...dockEl.value.querySelectorAll(OVERHANG_SELECTOR)];
  if (nodes.length === watchedPanels.length && nodes.every((node, index) => node === watchedPanels[index])) {
    return;
  }
  panelObserver.disconnect();
  watchedPanels = nodes;
  nodes.forEach((node) => panelObserver?.observe(node));
}

function viewportHeightPx(): number {
  if (typeof window === "undefined") return 0;
  return Math.round(window.visualViewport?.height ?? window.innerHeight);
}

/** Список стандартных сообщений не должен вылезать за верх чата: иначе его нельзя долистать. */
function syncQuickPanelMaxHeight(): void {
  if (!quickOpen.value) return;
  const dock = dockEl.value;
  const panel = dock?.querySelector<HTMLElement>(".chat-panel__quick");
  const chat = dock?.closest(".chat-panel");
  if (!dock || !panel || !(chat instanceof HTMLElement)) return;
  const availablePx = dock.getBoundingClientRect().top - chat.getBoundingClientRect().top;
  const maxHeight = quickPanelMaxHeight({
    availablePx,
    viewportPx: viewportHeightPx(),
  });
  panel.style.maxHeight = `${maxHeight}px`;
}

function syncDockSpace(): void {
  watchOverhangPanels();
  const el = dockEl.value;
  // На телефоне док лежит поверх ленты в обоих состояниях: с вводом и без него.
  const floating = compact.value;
  const dockHeight = floating && el ? Math.round(el.getBoundingClientRect().height) : 0;
  const next = dockHeight + DOCK_CLEARANCE + dockOverhang();
  syncQuickPanelMaxHeight();
  if (next === dockSpace.value) return;
  const delta = next - dockSpace.value;
  dockSpace.value = next;
  const scroller = messagesEl.value;
  // Читатель не у низа: сдвигаем ленту на прирост запаса, иначе плашка закрывает текст.
  if (scroller && !stickBottom.value && delta !== 0) {
    scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
  }
  settleToBottom();
}

/* На телефоне поле ввода монтируется заново при каждом открытии — высоту
   восстанавливаем по тексту, иначе длинный черновик окажется в одну строку. */
watch(composerOpen, () => void autoGrow(), { flush: "post" });

/* ── Стандартные сообщения: кнопки над композером ─────────────────────── */

/** Панель открыта (одна на док и на композер). */
const quickOpen = ref(false);
/** Меню выбора агента у скрепки. */
const agentMenuOpen = ref(false);

/** Меню «Сохранить в md» и экспорт ответа: состояние и файлы живут в композабле. */
const {
  saved: mdSaved,
  menuOpen: mdMenuOpen,
  withThoughts: mdWithThoughts,
  menuEl: mdMenuEl,
  toggleMenu: toggleMdMenu,
  closeMenu: closeMdMenu,
  clampMenu: clampMdMenu,
  saveSessionMarkdown,
  downloadBlob,
  downloadReply,
} = useExport({
  activeSession: () => activeSession.value,
  listMessages,
  closeOthers: () => {
    quickOpen.value = false;
    agentMenuOpen.value = false;
  },
});

/** Строка инструментов отдаёт своё мини-меню наружу: клампу нужен живой элемент. */
const toolbarRef = ref<InstanceType<typeof ChatToolbar> | null>(null);
watchEffect(() => {
  mdMenuEl.value = (toolbarRef.value?.menuEl as HTMLElement | null) ?? null;
});
/** Стандартные сообщения выбранного агента — нормализованы при чтении/сохранении. */
const quickReplies = computed(() => activeAgent.value?.settings.quickReplies ?? []);
/** «Стоп» в доке виден, только когда работает открытый диалог. */
const canStopHere = computed(() => busy.value);

function toggleQuick(): void {
  if (quickReplies.value.length === 0) return;
  quickOpen.value = !quickOpen.value;
  if (quickOpen.value) agentMenuOpen.value = false;
  if (quickOpen.value) void nextTick(() => syncQuickPanelMaxHeight());
}

/** Тап по стандартному сообщению: сразу в чат, панель сворачивается. */
async function sendQuick(text: string): Promise<void> {
  quickOpen.value = false;
  const value = String(text ?? "").trim();
  if (!value) return;
  // Набранный черновик не теряем: он вернётся в поле после отправки.
  const before = draft.value;
  draft.value = value;
  await send();
  if (!draft.value && before) draft.value = before;
}

/** Клик мимо панели сворачивает её — и на телефоне, и на десктопе. */
function onQuickOutside(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target?.closest) return;
  if (quickOpen.value) {
    if (!target.closest("[data-quick-trigger]") && !target.closest(".chat-panel__quick")) {
      quickOpen.value = false;
    }
  }
  if (tokenPickOpen.value) {
    if (!target.closest("[data-token-trigger]") && !target.closest(".chat-panel__token-pick")) {
      tokenPickOpen.value = false;
    }
  }
  if (agentMenuOpen.value) {
    if (!target.closest("[data-agent-trigger]") && !target.closest(".chat-panel__agent-menu")) {
      agentMenuOpen.value = false;
    }
  }
  // Мини-меню «Сохранить в md»: галочка и кнопка живут внутри своей обёртки.
  if (mdMenuOpen.value && !target.closest("[data-md-trigger]")) {
    closeMdMenu();
  }
  // Облачко в ленте закрывает только тап мимо него: клик по самому токену
  // приходит со stopPropagation, а клик внутри облачка — по его кнопкам.
  if ((fieldPick.value || chatPick.value) && !target.closest(".chat-panel__pick")) {
    hideTokenPicks();
  }
  // Панель имени гасим только тапом мимо композера/плашки выделения.
  // ⟨ › ⟩, чипы и selection-nav живут внутри формы: иначе перемотка
  // обнуляла activeHitId (capture pointerdown) и «схлопывала» панель.
  if (
    (activeHitId.value || panelTokenized.value) &&
    !target.closest(".chat-panel__composer") &&
    !target.closest(".privacy-composer-chrome") &&
    !target.closest(".token-name-panel") &&
    !target.closest(".privacy-hit-nav") &&
    !target.closest(".chat-panel__token-row") &&
    !target.closest(".chat-panel__selection")
  ) {
    activeHitId.value = null;
    panelTokenized.value = false;
    panelName.value = "";
    panelValue.value = "";
  }
}

useEscapeKey((event) => {
  quickOpen.value = false;
  agentMenuOpen.value = false;
  closeMdMenu();
  if (fieldPick.value || chatPick.value) {
    event.preventDefault();
    hideTokenPicks();
  }
  if (activeHitId.value) {
    event.preventDefault();
    activeHitId.value = null;
  }
});

function toggleAgentMenu(): void {
  agentMenuOpen.value = !agentMenuOpen.value;
  if (agentMenuOpen.value) {
    quickOpen.value = false;
    closeMdMenu();
  }
}

/** Агент сессии: следующие ответы и стандартные сообщения — от него. */
async function chooseAgent(id: string): Promise<void> {
  agentMenuOpen.value = false;
  if (props.channelGate && !props.channelGate.engage.some((entry) => entry.memberId === id)) {
    error.value = t("chat.error.engageDenied");
    return;
  }
  const session = activeSession.value;
  if (session && session.agentId !== id) {
    const previous = session.agentId;
    await stampUnownedReplies(session.id, previous);
    await assignSessionAgent(session.id, id);
  }
  agentId.value = id;
}
let compactQuery: MediaQueryList | null = null;
/** Клик по кнопке внутри формы (файл, микрофон) не должен закрывать ввод. */
let blurGuardUntil = 0;

function guardBlur(): void {
  blurGuardUntil = Date.now() + 1_500;
}

function syncCompact(matches: boolean): void {
  compact.value = matches;
  if (props.keepComposer) {
    composerOpen.value = true;
    return;
  }
  // Пустой диалог без поля бесполезен на любой ширине.
  if (sessionsLoaded.value && !activeSessionId.value) composerOpen.value = true;
}

// Новый диалог (в том числе после закрытия последнего) — поле ввода сразу.
// Ждём загрузки диалогов: до неё «нет открытого» ничего не значит.
watch([activeSessionId, sessionsLoaded], ([id, loaded]) => {
  if (props.keepComposer) {
    composerOpen.value = true;
    return;
  }
  if (!compact.value || !loaded) return;
  if (!id) composerOpen.value = true;
});

function openComposer(): void {
  holdVoiceSend();
  quickOpen.value = false;
  composerOpen.value = true;
  void nextTick(() => composerEl.value?.focus());
}

/** Кнопка «Токены» в свёрнутом доке: включает режим (если надо) и открывает ввод. */
function closeComposer(): void {
  if (props.keepComposer) return;
  composerOpen.value = false;
  fieldPick.value = null;
  fieldPickAnchor.value = null;
}

/** Тап по полотну чата прячет открытый ввод и снова показывает его. */
function onChatTap(event: MouseEvent): void {
  // Открытая панель стандартных сообщений: первый тап по полотну её сворачивает.
  if (quickOpen.value) {
    quickOpen.value = false;
    return;
  }
  // Тап по ⟦токену⟧ — показать пару «токен ↔ значение», ввод не открываем.
  if (pickTokenAt(event.clientX, event.clientY)) return;
  // Тап по подсветке (значение справочника) — облачко уже открыто кликом
  // markdown; закрывать его здесь нельзя, иначе оно «мелькает и пропадает».
  const lit = (event.target as HTMLElement | null)?.closest?.(".md-token, .md-offer");
  if (lit) return;
  const target = event.target as HTMLElement | null;
  // Низ панели (док, панель токенов, плашки) — не «полотно чата».
  if (target && dockEl.value?.contains(target)) return;
  if (target?.closest("button, a, input, textarea, select, details, summary")) return;
  if (props.keepComposer) return;
  if (composerOpen.value) closeComposer();
  else openComposer();
}

/**
 * Потеря фокуса: закрываем, только если фокус ушёл за пределы нижней панели.
 *
 * Раньше проверялась одна форма — и любое нажатие на панель токенов, плашку
 * выделения или подсказку ⟦…⟧ закрывало ввод вместе с ними. Проверяем весь док.
 */
function onComposerBlur(event: FocusEvent): void {
  if (props.keepComposer || !compact.value) return;
  if (Date.now() < blurGuardUntil) return;
  const next = event.relatedTarget as Node | null;
  if (next && dockEl.value?.contains(next)) return;
  // Тап по панелям токенов (полоса кнопок, список ⟦имя⟧, плашка выделения)
  // ввод не закрывает: они возвращают фокус в поле сами.
  if ((next as HTMLElement | null)?.closest?.(".chat-panel__token-pick, .chat-panel__tokenbar, .chat-panel__token-row, .token-name-panel, .privacy-composer-chrome, .chat-panel__selection, .token-sheet")) return;
  // В поле есть выделение — плашка над ним нужна, а сворачивание ввода её
  // прятало бы: человек выделил слово, тапнул мимо поля (в ленту), а действий
  // так и не увидел. Пока выделение живо, ввод не закрываем.
  if (selectionRange.value) return;
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active && dockEl.value?.contains(active)) return;
    // Панели токенов возвращают фокус в поле: пока тап был по ним или фокус
    // остался на одной из их кнопок, ввод не сворачиваем — иначе после
    // вставки ⟦имя⟧ пропадало и поле, и клавиатура.
    if (
      active?.closest?.(
        ".chat-panel__token-pick, .chat-panel__tokenbar, .chat-panel__token-row, .token-name-panel, .privacy-composer-chrome, .chat-panel__selection, .token-sheet",
      )
    )
      return;
    // Облачко над подсветкой живёт вне дока: тап по нему — работа с токеном,
    // а не уход из чата. Пока облачко открыто, ввод не сворачиваем.
    if (active?.closest(".chat-panel__pick")) return;
    if (chatPick.value || fieldPick.value) return;
    if (selectionRange.value) return;
    closeComposer();
  }, 150);
}

/**
 * Кнопки панели (док, подсказки ⟦…⟧, справочник токенов, облачко выбора)
 * не забирают фокус у поля ввода.
 *
 * На телефоне тап по кнопке сначала уводит фокус из textarea: клавиатура
 * схлопывается, экран прыгает, поле ввода сворачивается — и только потом
 * приходит click. Гасим pointerdown, пока фокус в поле: фокус остаётся в
 * textarea, click приходит как обычно.
 *
 * touchstart НЕ трогаем: его отмена в мобильных браузерах подавляет click,
 * и кнопки перестают работать (проверено в Chromium с touch-эмуляцией).
 * Ленту и поля тоже не трогаем — тап по ним закрывает ввод осознанно.
 */
function onPanelPress(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  if (target.closest("input, textarea, select, label, summary, [contenteditable='true']")) return;
  if (target.closest(".chat-panel__messages")) return;
  if (!target.closest("button, a, [role='button']")) return;
  const active = document.activeElement as HTMLElement | null;
  // Панель ввода и лист токенов: в обоих есть своё поле, и потеря фокуса
  // означает схлопнутую клавиатуру. Переключатель «скрыть/показать» живёт
  // в обоих местах, поэтому закрываем оба случая.
  // Панель вставки ⟦имя⟧, полоса кнопок и плашка выделения возвращают фокус
  // в поле сами: тап по ним не должен ни уводить фокус, ни запускать
  // сворачивание ввода через onComposerBlur.
  const inTokenPanels = Boolean(
    target.closest(
      ".chat-panel__token-pick, .chat-panel__tokenbar, .chat-panel__token-row, .token-name-panel, .privacy-composer-chrome, .chat-panel__selection, .token-sheet",
    ),
  );
  if (inTokenPanels || active?.closest(".chat-panel__composer, .token-sheet")) {
    blurGuardUntil = Date.now() + 1_500;
    if (event.cancelable) event.preventDefault();
  }
}

/* ── Сеть и стабильность ──────────────────────────────────────────────── */

const { online } = useConnection({
  liveTurnCount: () => liveTurnCount(),
  activeSessionId: () => activeSessionId.value ?? null,
  resumePending,
});

interface QueuedMessage extends ComposerPayload {
  id: string;
  /** false — текст уже поправлен в истории, дублировать сообщение не нужно. */
  persist: boolean;
  /** Диалог, в который реплика была написана: очередь переживает переключение. */
  sessionId?: string;
  /** Когда реплику поставили в очередь — по этому времени восстанавливается порядок. */
  at: number;
}

/**
 * Очередь при занятом агенте: очередь, отметки начатой отправки и потолок
 * одновременных ходов живут в `application/turn-runner`.
 */
const runner = createTurnRunner<QueuedMessage>({
  limit: 3,
  // `dispatch` объявлена ниже — вызов происходит уже после старта компонента.
  dispatch: (item, sessionId) => dispatch(item, item.persist, sessionId),
  hasTurn: (sessionId) => turns.value[sessionId] !== undefined,
  openTurnIds: () => Object.keys(turns.value),
  sessionExists: (sessionId) => sessions.value.some((session) => session.id === sessionId),
  onError: (e) => {
    error.value = describeError(e, t);
  },
  onMissingSession: () => {
    error.value = t("chat.error.noSession");
  },
});

/** Очередь при занятом агенте: можно отправить, изменить или убрать. */
const queue = runner.queue;

/** Контекст, приложенный к следующей реплике (чипы над полем ввода). */
const contextChips = ref<ContextChip[]>([]);
/** Модалка «@» — поиск диалогов и проектов. */
const contextPickerOpen = ref(false);
/** Сервер разрешает управлять проектами (гость с ограничением — нет). */
const projectManageable = ref(true);
/** Состояние чипа: идёт расчёт саммари или случилась ошибка. */
const contextStates = ref<Record<string, "summarizing" | "error" | undefined>>({});
/** Проекты для модалки. */
const contextProjects = ref<Project[]>([]);
/** Диалоги, которые есть только на сервере. */
const contextRemote = ref<
  { id: string; remoteId: string; serverId: string; title: string; messageCount?: number; updatedAt: number }[]
>([]);

/** Проекты и серверные диалоги для модалки: обновляем при каждом открытии. */
async function refreshContextSources(): Promise<void> {
  try {
    contextProjects.value = await listProjects();
  } catch {
    contextProjects.value = [];
  }
  const remote: typeof contextRemote.value = [];
  const known = new Set(sessions.value.map((item) => item.serverId).filter(Boolean));
  try {
    for (const server of await listServers()) {
      try {
        const client = await clientFor(server);
        const list: ServerSession[] = await client.list();
        for (const item of list) {
          if (known.has(item.id)) continue;
          remote.push({
            id: `srv:${item.id}`,
            remoteId: item.id,
            serverId: server.id,
            title: item.title,
            messageCount: item.messageCount,
            updatedAt: item.updatedAt,
          });
        }
      } catch {
        continue;
      }
    }
  } catch {
    // Офлайн: показываем только локальные диалоги и проекты.
  }
  contextRemote.value = remote;
}

function openContextPicker(): void {
  void refreshContextSources();
  // Ограниченный гость видит проекты, но не управляет ими — кнопки прячем.
  void projectScope().then((scope) => {
    projectManageable.value = scope.manage;
  });
  contextPickerOpen.value = true;
}

/** Повторный клик по тому же источнику в том же режиме убирает чип. */
function toggleContextChip(chip: ContextChip): void {
  const exists = contextChips.value.some((item) => item.key === chip.key);
  contextChips.value = exists
    ? contextChips.value.filter((item) => item.key !== chip.key)
    : [...contextChips.value, chip];
}

function removeContextChip(key: string): void {
  contextChips.value = contextChips.value.filter((item) => item.key !== key);
  const rest = { ...contextStates.value };
  delete rest[key];
  contextStates.value = rest;
}

async function newContextProject(name: string, sessionIds: string[]): Promise<void> {
  try {
    const project = await createProject(name, sessionIds);
    contextProjects.value = await listProjects();
    // Свежесозданный проект сразу прикладываем саммари: это его типичное применение.
    toggleContextChip(
      makeChip({ kind: "project", mode: "summary", id: project.id, title: project.name }),
    );
  } catch (e) {
    error.value = describeError(e, t);
  }
}

async function dropContextProject(id: string): Promise<void> {
  try {
    await removeProject(id);
    contextChips.value = contextChips.value.filter((chip) => !(chip.kind === "project" && chip.id === id));
    contextProjects.value = await listProjects();
  } catch (e) {
    error.value = describeError(e, t);
  }
}

/** Модалка саммари: текст и состояние расчёта. */
const summaryModalOpen = ref(false);
const summaryModalBusy = ref(false);
const summaryModalTitle = ref("");
const summaryModalText = ref("");

function openSummaryModal(title: string, text: string, busy = false): void {
  summaryModalTitle.value = title;
  summaryModalText.value = text;
  summaryModalBusy.value = busy;
  summaryModalOpen.value = true;
}

/** Саммари текущего диалога из шапки. */
async function summarizeActiveDialog(): Promise<void> {
  const session = activeSession.value;
  if (!session) return;
  await summarizeDialog(session);
}

/**
 * Саммари диалога: свежее — сразу в модалку; иначе считаем (инкремент от
 * прошлого) и открываем результат. Кнопка в истории и в шапке зовут одно.
 */
async function summarizeDialog(session: Session): Promise<void> {
  const list = session.id === activeSessionId.value ? messages.value : await listMessages(session.id);
  const count = list.length;
  const fresh = summaryIsFresh(session.summary, count);
  if (fresh && session.summary?.text) {
    openSummaryModal(t("chat.ctx.summarize"), session.summary.text);
    return;
  }

  const agent = agents.value.find((item) => item.id === session.agentId) ?? activeAgent.value;
  if (!agent) {
    error.value = t("chat.error.chooseAgent");
    return;
  }
  try {
    openSummaryModal(t("chat.ctx.summarize"), "", true);
    showNotice(t("chat.ctx.summarizing"), 4000);
    const key = await getAgentKey(agent);
    const result = await summarizeSession(
      session,
      list,
      {
        agent,
        apiKey: key,
        peers: agents.value,
        openKey: getAgentKey,
      },
      session.summary,
    );
    await saveSessionSummary(session, {
      text: result.text,
      model: result.model,
      updatedAt: Date.now(),
      stale: false,
      coveredMessageCount: result.coveredMessageCount,
      coveredUntil: result.coveredUntil,
    });
    await loadSessions();
    summaryModalBusy.value = false;
    summaryModalText.value = result.text;
    showNotice(t("chat.ctx.summaryReady"), 4000);
  } catch (e) {
    summaryModalOpen.value = false;
    summaryModalBusy.value = false;
    error.value = describeError(e, t);
  }
}

/** Саммари проекта из модалки проекта: то же правило свежести и инкремента. */
async function summarizeActiveProject(): Promise<void> {
  const project = projectEditing.value;
  if (!project) return;
  const entries = await projectWithMessages(project, sessions.value);
  const count = entries.reduce((sum, entry) => sum + entry.messages.length, 0);
  if (summaryIsFresh(project.summary, count) && project.summary?.text) {
    openSummaryModal(t("project.summary"), project.summary.text);
    return;
  }
  const agent = activeAgent.value;
  if (!agent) {
    error.value = t("chat.error.chooseAgent");
    return;
  }
  try {
    openSummaryModal(t("project.summary"), "", true);
    showNotice(t("chat.ctx.summarizing"), 4000);
    const key = await getAgentKey(agent);
    const result = await summarizeProject(
      project.name,
      entries,
      {
        agent,
        apiKey: key,
        peers: agents.value,
        openKey: getAgentKey,
      },
      project.summary,
    );
    const saved = await saveProjectSummary(project.id, {
      text: result.text,
      model: result.model,
      updatedAt: Date.now(),
      stale: false,
      coveredMessageCount: result.coveredMessageCount,
      coveredUntil: result.coveredUntil,
    });
    projectEditing.value = saved;
    await refreshHeaderProjects();
    summaryModalBusy.value = false;
    summaryModalText.value = result.text;
    showNotice(t("chat.ctx.summaryReady"), 4000);
  } catch (e) {
    summaryModalOpen.value = false;
    summaryModalBusy.value = false;
    error.value = describeError(e, t);
  }
}

/* ── Очередь в IndexedDB: закрыл вкладку — реплики не пропали ──────────── */

/** Восстановленная запись → реплика в памяти (картинки в IndexedDB не едут). */
function toQueuedMessage(item: RestoredQueue): QueuedMessage {
  return {
    id: item.id,
    persist: item.persist,
    sessionId: item.sessionId,
    at: item.at,
    text: item.text,
    // Картинки в IndexedDB не сохраняются — см. `lib/queue.ts`.
    images: [],
    docs: item.docs,
  };
}

const { restoreQueue, flushQueue } = useChatQueue<QueuedMessage>({
  queue,
  sessions,
  sessionsLoaded,
  // `pumpQueue` объявлена ниже — вызов идёт уже после старта компонента.
  pump: (skipSessionId) => pumpQueue(skipSessionId),
  adapt: toQueuedMessage,
  notice,
  t,
});

/**
 * «Отправить сейчас» по диалогам: прерываем ход этого диалога и шлём реплику.
 * Ключ — id диалога, чтобы заявки из разных диалогов не перепутались.
 */
const immediate = ref<Record<string, QueuedMessage>>({});

/** Ход в диалоге идёт или вот-вот начнётся. */
const isBusySession = runner.isBusy;

/** Сколько диалогов работает прямо сейчас. */
const liveTurnCount = runner.live;

/** Отправить реплику из очереди в её диалог, не дожидаясь чужих ходов. */
const startQueued = runner.start;

/**
 * Раздать очередь по диалогам: каждая сессия берёт свою первую реплику,
 * но не больше потолка одновременных ходов (`runner.limit`).
 */
async function pumpQueue(skipSessionId?: string): Promise<void> {
  await runner.pump(skipSessionId);
}
/**
 * Реплика, забранная в поле ввода. Из ленты она убрана, отправка создаст
 * новое сообщение, а отмена вернёт её на прежнее место.
 */
interface LiftedMessage {
  message: Message;
  /** Что было в поле до переноса — вернём при отмене. */
  draftBefore: string;
  /** Формы черновика до переноса — у отмены они тоже свои. */
  draftForms: string[];
}
const lifted = ref<LiftedMessage | null>(null);

/** Индикаторы хода показываем только в том диалоге, где идёт ответ. */
const liveStreaming = computed(() => activeTurn.value?.streaming ?? "");
const liveTyping = computed(() => activeTurn.value?.typing === true);

const {
  feed,
  renderedFeed,
  hiddenCount,
  showEarlier,
  stickBottom,
  canJumpTop,
  canJumpEnd,
  jumpVisible,
  updateJumpHints,
  jumpToTop,
  jumpToEnd,
  onMessagesScroll,
  scrollToBottom,
  settleToBottom,
} = useChatFeed({
  messages,
  activeSessionId,
  streaming: liveStreaming,
  typing: liveTyping,
  liftedId: () => lifted.value?.message.id,
  messagesEl,
  scheduleChatPickPlace,
});

const {
  LIVE_KEY,
  messageClock,
  messageElapsed,
  turnThoughts,
  turnThoughtText,
  thoughtExpanded,
  toggleThought,
  onThoughtTap,
  liveThoughts,
  liveThoughtText,
  roleLabel,
  agentRoleLabel,
} = useFeedMeta({
  feed,
  durationUnits,
  agents: () => agents.value,
  activeAgent: () => activeAgent.value,
  activeSession: () => activeSession.value,
  t,
});

/**
 * Все диалоги: по ним строятся вкладки. Фильтр по агенту и поиск живут
 * в HistorySheet — список там один и тот же, без деления по агенту
 * (решение Сергея, 22.11.2026).
 */
const allSessions = computed<Session[]>(() => sessions.value);

/** Полоска недавних диалогов: порядок вкладок и закрытые живут в useSessionTabs. */
const {
  tabs: recentTabs,
  remember: rememberTab,
  forget: forgetTab,
} = useSessionTabs(allSessions, activeSessionId);

/** Сессии, где агент сейчас отвечает или ждёт своей очереди. */
const busySessionIds = computed<Set<string>>(() => {
  const ids = new Set<string>(Object.keys(turns.value));
  for (const id of runner.dispatching.value) ids.add(id);
  for (const item of queue.value) {
    if (item.sessionId) ids.add(item.sessionId);
  }
  return ids;
});

watch(busySessionIds, (ids) => publishBusySessions(ids), { immediate: true });

/** Очередь открытого диалога: у каждой сессии своя, чужие ждут у себя. */
const sessionQueue = computed(() =>
  queue.value.filter((q) => !q.sessionId || q.sessionId === activeSessionId.value),
);

/** Полное название диалога для модалки (обрезанный заголовок не прочитать). */
const titleShown = ref("");
/** До какого времени гасим click после долгого тапа. */
let pressGuardUntil = 0;

/** Диалог, который переименовываем: модалка открывается долгим тапом по вкладке. */
const renameTarget = ref<{ id: string; title: string } | null>(null);

function openRename(id: string, title: string): void {
  renameTarget.value = { id, title: title || t("chat.newDialog") };
  // Тап, завершивший долгое нажатие, не должен открыть диалог под модалкой.
  pressGuardUntil = Date.now() + 700;
}

async function applyRename(name: string): Promise<void> {
  const target = renameTarget.value;
  renameTarget.value = null;
  if (!target || !name) return;
  await renameSession(target.id, name);
}

/** true — этот click пришёл сразу после долгого тапа, действие не нужно. */
function clickAfterLongPress(): boolean {
  if (Date.now() >= pressGuardUntil) return false;
  pressGuardUntil = 0;
  return true;
}

function onTabClick(id: string): void {
  if (clickAfterLongPress()) return;
  void openSession(id);
}

/**
 * Крестик на вкладке. Если закрыт открытый диалог — сразу открываем соседний:
 * справа, у крайней справа — слева. Последняя вкладка даёт чистый новый диалог.
 * Закрытие чужой вкладки текущий диалог не трогает.
 */
function closeChatTab(id: string): void {
  const ids = recentTabs.value.map((session) => session.id);
  const wasOpen = id === activeSessionId.value;
  forgetTab(id);
  if (!wasOpen) return;
  const next = tabAfterClose(ids, id);
  if (next) {
    void openSession(next);
    return;
  }
  newSession();
}

/** Диалог, у которого подтверждаем удаление. */
const confirmDeleteId = ref("");
/** Ответ, который подтверждаем перегенерировать вместе с хвостом. */
const confirmRegenerateId = ref("");
const confirmRegenerateMessage = computed<Message | undefined>(() =>
  messages.value.find((m) => m.id === confirmRegenerateId.value),
);
const confirmDeleteSession = computed<Session | undefined>(() =>
  sessions.value.find((s) => s.id === confirmDeleteId.value),
);

/**
 * Текст подтверждения удаления: у инициатора серверного диалога предупреждаем,
 * что он исчезнет и с сервера (у других останутся их локальные копии).
 */
const deleteConfirmText = computed(() => {
  const session = confirmDeleteSession.value;
  if (!session) return "";
  if (session.serverId && session.serverOwned) {
    return t("chat.deleteConfirmServer", { title: session.title });
  }
  return t("chat.deleteConfirm", { title: session.title });
});

/**
 * Проект открытого диалога: именно его показывает чип в шапке.
 * Пока диалога нет (экран «Новый диалог»), чип показывает выбранный проект —
 * именно в него попадёт первая отправка. Иначе новый диалог выглядел как
 * «Без проекта», хотя проект выбран сверху.
 */
const chatProjectId = computed<string | null>(() =>
  activeSession.value ? activeSession.value.projectId ?? null : activeProjectId.value ?? null,
);

/**
 * Сервер черновика: «сервер без проекта» из шапки или serverRef открытой
 * серверной сессии без проекта. По нему чип подписывает сервер, а первая
 * реплика создаёт диалог на сервере, а не локально.
 */
const chatServerId = computed<string | null>(() => {
  const session = activeSession.value;
  if (session) return session.projectId ? null : session.serverRef ?? null;
  return activeServerId.value ?? null;
});

/** Новый диалог наследует проект открытого: писать в тот же контекст ожидаемо. */
function newSessionProjectId(): string | undefined {
  return draftProjectId(activeSession.value?.projectId, activeProjectId.value);
}

/** Активный проект на сервере: id сервера и проекта — диалог родится там же. */
function activeServerProject(): { serverId: string; projectId: string } | null {
  const id = activeProjectId.value;
  if (!id) return null;
  const project = headerProjects.value.find((item) => item.id === id);
  if (!project?.serverId) return null;
  return { serverId: project.serverId, projectId: project.id };
}

/**
 * Запись под первую реплику. Локальный проект — как раньше; серверный —
 * диалог создаётся на сервере и сразу кладётся копия в проект, чтобы
 * серверный проект вёл себя ровно как локальный. Сервер без проекта —
 * диалог тоже на сервере, просто без projectId.
 */
async function createSessionForDraft(agentId: string, title: string): Promise<Session> {
  const remote = activeServerProject();
  if (!remote) {
    const serverRef = chatServerId.value;
    if (serverRef) return createServerSession(serverRef, title, agentId);
    return createSession(agentId, title, newSessionProjectId());
  }
  const created = await createServerSession(remote.serverId, title, agentId);
  const linked: Session = { ...created, projectId: remote.projectId };
  await putSession(linked);
  // Привязка к проекту должна жить и на сервере: иначе диалог, созданный
  // здесь, открывается с другого устройства как «Без проекта».
  await syncProjectToServer(remote.projectId);
  return linked;
}

const {
  feedSelection,
  feedName,
  feedShared,
  feedMatch,
  feedAlreadyToken,
  feedPanel,
  clearFeedSelection,
  onFeedSelectSoon,
  pickTokenAt,
  disposeFeedSelection,
  replaceSelectionInMessage,
  untokenizeSelectionInMessage,
  createTokenFromFeed,
  applyFeedDialogName,
} = useFeedSelection({
  t,
  error,
  notice,
  messages,
  sessions,
  activeSession,
  composerEl,
  isTokenSession,
  declinedEntries,
  entriesForSession,
  plainOccurrenceCount,
  displayContent,
  replaceValues: (text, onHit, entries) =>
    replaceValues(text, onHit, entries as Parameters<typeof replaceValues>[2]),
  tokenEntryByName,
  saveToken,
  editMessage,
  noteSessionToken: (entry) => noteSessionToken(entry as Parameters<typeof noteSessionToken>[0]),
  scopeForNewToken,
  nextFreeTokenName,
  sessionEntryByName,
  bindEntryToSession,
  describeError: (e) =>
    e instanceof TokenError ? tokenErrorText(e.code, t) : t("tokens.error.save_failed"),
  commitDialogName,
  openChatMark,
  chatPick,
});

watch(
  () => isTokenSession(activeSession.value),
  (on) => {
    if (on) return;
    clearSelection();
    finishOccurrences();
    fieldPick.value = null;
    fieldPickAnchor.value = null;
    clearFeedSelection();
    resetPrivacyCheck();
    privacySendOpen.value = false;
    privacySendStep.value = 1;
  },
);

watch(
  [compact, composerOpen, selectionBanner, feedSelection, tokenSessionNow, lifted],
  () => void nextTick(syncDockSpace),
  { flush: "post" },
);

const activeAgent = computed(() =>
  agents.value.find((a) => a.id === (activeSession.value?.agentId ?? agentId.value)),
);

/**
 * Доставка реплики агенту: проверки, создание диалога, история, ход.
 * Список зависимостей длинный, но плоский — dispatch не держит своих ref'ов.
 */
/**
 * Ход диалога целиком: отправка, ответ, ошибки, повтор и раздача очереди.
 * Сценарий живёт в `views/chat/useChatExchange`, здесь — только проводка:
 * живой ход, лента, очередь, транспорт и учёт вызовов.
 */
const { run: runExchange } = useChatExchange<QueuedMessage>({
  activeSessionId,
  error,
  lastText,
  autoSpeak,
  notice,
  usedToday,
  focusComposer: () => composerEl.value,
  takeImmediate: (sessionId) => {
    const next = immediate.value[sessionId];
    if (!next) return undefined;
    const rest = { ...immediate.value };
    delete rest[sessionId];
    immediate.value = rest;
    return next;
  },
  turnOf,
  openTurn,
  patchTurn,
  closeTurn,
  appendStream,
  appendMessage,
  removeMessageByServerId,
  sendTurn: async ({ session, agent, text, media, history, signal, events, attachments }) => {
    const key = await getAgentKey(agent);
    const response = await sendToAgent(
      agent,
      key,
      {
        message: props.channelWorkflow?.prompt ? `${props.channelWorkflow.prompt}\n\n${text}` : text,
        media,
        attachments,
        sessionId: session.id,
        settings: agent.settings,
        history,
      },
      {
        signal,
        peers: agents.value,
        openKey: getAgentKey,
        events: {
          onTyping: (on) => events.typing(on),
          onDelta: (_id, chunk) => events.delta(chunk),
          onMessage: (m) => events.message({ content: m.content, kind: m.kind, id: m.id }),
          onDelete: (id) => events.remove(id),
          onNotice: (text) => events.notice(text),
          onLinkState: (state) => events.linkState(state),
        },
      },
    );
    return {
      reply: response.reply,
      incoming: await collectIncoming(agent, key, response.attachments ?? []),
      serverId: response.serverId,
      model: response.model,
      usage: response.usage,
    };
  },
  startQueued,
  pumpQueue,
  stopDictation,
  storedContent,
  spokenContent,
  speak,
  isTokenSession,
  setSessionError,
  showNotice,
  notifyAnswer: (payload) =>
    notifyAnswer(payload, { settings: noticeSettings.value, permission: noticePermission.value }),
  rememberPendingTurn,
  forgetPendingTurn,
  reportAgentUse,
  recordCall,
  refreshUsage,
  scheduleLinkRetry,
  t,
});

const {
  dispatch,
  sendNow: sendNowBase,
  sendQueuedNow,
  removeQueued,
} = useChatSend({
  error,
  contextStates,
  activeSession,
  activeSessionId,
  sessions,
  agents,
  agentId,
  activeProjectId,
  pendingTokenSendAck: () => pendingTokenSendAck,
  clearPendingTokenSendAck: () => {
    pendingTokenSendAck = false;
  },
  lifted,
  t,
  isTokenSession,
  tokensReady,
  loadTokens,
  // Маскирование только из модалки («Скрыть и отправить»); иначе текст как есть.
  fixOutgoing: async (text) => ({ text, ok: true }),
  withinLimit,
  continueAutonomous: async (agent, sessionId) => {
    const gate = props.channelGate;
    const role = gate?.autonomousIds?.includes(agent.id) ? ROLE_AUTONOMOUS : undefined;
    const allowed = await withinLimit(agent);
    if (!shouldContinueAutonomous({
      role,
      block: allowed ? null : "cap",
      turnsDone: 0,
      stopped: turnOf(sessionId)?.stoppedByUser === true,
    })) return null;
    return t("chat.autonomousContinue");
  },
  createSession,
  claimPendingTokens,
  applyPendingTokenMode,
  ackTokenSend,
  loadMessages,
  getAgentKey,
  showNotice,
  projectPreamble: async (projectId) => {
    if (!projectId) return [];
    const project = await getProject(projectId);
    return projectPreambleParts(project);
  },
  appendMessage,
  removeMessage,
  listMessages,
  messages,
  visibleHistory,
  historyFor,
  storedContent,
  keepForms,
  collectAutoTokens,
  exchange: runExchange,
  notice,
  activeAgent,
  pendingTokenSend,
  takeComposer,
  dropLifted,
  showTokenText,
  keptForms,
  describeError,
  queue,
  immediate,
  startQueued,
  stopTurn,
  isBusySession,
  liveTurnCount,
  turnLimit: () => runner.limit,
  newId,
  startSession,
});

/** Большой файл: сначала согласие на нарезку, потом отправка. */
async function rememberPersonMessage(
  sessionId: string,
  content: string,
  remoteId: string,
  authorName: string,
  createdAt = Date.now(),
): Promise<void> {
  if (messages.value.some((item) => item.remoteId === remoteId)) return;
  const message: Message = {
    id: newId("msg"),
    sessionId,
    role: "user",
    content,
    createdAt,
    remoteId,
    authorName,
  };
  await putMessage(message);
  if (activeSessionId.value === sessionId) messages.value = [...messages.value, message];
}

async function peopleClient() {
  const placeId = props.peopleRoom?.placeId;
  if (!placeId) return null;
  const server = (await listServers()).find((item) => item.id === placeId);
  if (!server) return null;
  return clientFor(server);
}

async function pullPeopleRoom(): Promise<void> {
  const room = props.peopleRoom;
  const sessionId = activeSessionId.value;
  if (!room || !sessionId) return;
  try {
    const client = await peopleClient();
    if (!client) return;
    const payload = await client.getPeopleRoom(room.roomId);
    const status = await client.status();
    const own = new Set<string>();
    if (status.role === "owner") own.add("person:owner");
    const people = await client.listPeople();
    const mine = people.find((person) => person.accessId && person.accessId === status.accessId);
    if (mine) own.add(mine.id);
    const add = peopleMessagesToAdd(messages.value, payload.messages, own);
    for (const item of add) {
      await rememberPersonMessage(sessionId, item.content, item.id, item.authorName, item.createdAt);
    }
  } catch {
    error.value = t("messenger.peopleSendFailed");
  }
}

/**
 * Комната людей и канал: без @ модель не зовётся, если их несколько.
 * Единственная модель или агент получает сообщение и без @.
 */
async function sendWithoutModel(): Promise<boolean> {
  const text = draft.value;
  const allowed = props.channelGate
    ? new Set(props.channelGate.engage.map((entry) => entry.memberId))
    : props.roomModelIds
      ? new Set(props.roomModelIds)
      : null;
  const called = props.peopleRoom || props.channelGate
    ? addressedModel(text, mentionTargets.value, allowed)
    : mentionedModel(text, mentionTargets.value, allowed);
  if (called) {
    if (agentId.value !== called.id) await chooseAgent(called.id);
    if (!props.peopleRoom) return false;
  } else if (!props.peopleRoom && !props.channelGate) {
    return false;
  } else if (!called && props.channelWorkflow?.script) {
    const script = parseWorkflowScript(props.channelWorkflow.script);
    const turns = messages.value.filter((item) => item.role === "assistant").length;
    const speaker = nextQueueSpeaker(script, props.channelWorkflow.seats, props.channelWorkflow.delegates, turns);
    if (speaker && agents.value.some((agent) => agent.id === speaker)) {
      if (agentId.value !== speaker) await chooseAgent(speaker);
      return false;
    }
  }

  const session = activeSession.value;
  if (!session) {
    error.value = t("chat.error.noSession");
    return true;
  }

  if (props.peopleRoom) {
    const prepared = preparePersonMessage(props.peopleRoom.placeId, text);
    if (!prepared.ok) {
      error.value = t("messenger.peopleSendFailed");
      return true;
    }
    const client = await peopleClient();
    if (!client) {
      error.value = t("messenger.peopleSendFailed");
      return true;
    }
    try {
      const saved = await client.postPersonMessage(props.peopleRoom.roomId, prepared.text);
      await rememberPersonMessage(session.id, prepared.text, saved.id, saved.authorName, saved.createdAt);
    } catch {
      error.value = t("messenger.peopleSendFailed");
      return true;
    }
  } else if (!called) {
    await appendMessage(session.id, "user", storedContent(text, session));
  }

  if (!called) {
    draft.value = "";
    composerField.value = "";
    closeMention();
    return true;
  }

  await dispatch({ text, images: [], docs: [] }, false);
  draft.value = "";
  composerField.value = "";
  closeMention();
  return true;
}

async function deliverSendNow(): Promise<void> {
  if (await sendWithoutModel()) return;
  const largeDocs = pendingDocs.value.filter((doc) => doc.large);
  if (largeDocs.length === 0) {
    await sendNowBase();
    return;
  }
  const total = largeDocs.reduce((sum, doc) => sum + doc.bytes, 0);
  const parts = largeDocs.reduce(
    (sum, doc) => sum + Math.ceil(doc.bytes / MAX_DOCUMENT_BYTES),
    0,
  );
  chunkConfirm.value = {
    name: largeDocs[0].name,
    size: total,
    parts,
    count: largeDocs.length,
  };
  const ok = await new Promise<boolean>((resolve) => {
    chunkConfirmResolve = resolve;
  });
  if (ok) await sendNowBase();
}

function onChunkConfirm(): void {
  chunkConfirm.value = null;
  chunkConfirmResolve?.(true);
  chunkConfirmResolve = null;
}

function onChunkCancel(): void {
  chunkConfirm.value = null;
  chunkConfirmResolve?.(false);
  chunkConfirmResolve = null;
}

/** Свежий скан перед модалкой: после отмены находки остаются подсвеченными. */
async function gatePrivacySend(): Promise<boolean> {
  if (!isTokenSession(activeSession.value)) return false;
  const count = await prepareSendCheck();
  if (count <= 0) return false;
  // Перед модалкой — режим токенов: видно то же, что уйдёт агенту.
  if (viewValues.value) viewValues.value = false;
  privacySendOpen.value = true;
  privacySendStep.value = 1;
  return true;
}

/** Вложения, которые не проверить, защищённый диалог не отправляет; поле не чистим. */
function blockUncheckable(): boolean {
  if (!isTokenSession(activeSession.value)) return false;
  const files = uncheckableFiles(pendingImages.value, pendingDocs.value, t("chat.uncheckableImages"));
  if (files.length === 0) return false;
  error.value = t("chat.uncheckableFiles", { files: files.join(", ") });
  return true;
}

/**
 * Отправка в защищённом режиме: сначала показать токены (не значения),
 * спросить подтверждение, при open-ПД — модалка щита.
 *
 * Агенту значения не уходят (`forAgent`); UI не должен слать «вслепую»
 * из режима просмотра значений.
 */
async function send(): Promise<void> {
  error.value = "";
  notice.value = "";
  if (!activeAgent.value && !props.peopleRoom) {
    error.value = t("chat.error.chooseAgent");
    return;
  }
  const session = activeSession.value;
  const tokenSession = session ? isTokenSession(session) : isTokenSession(null);
  if (!tokenSession) {
    await deliverSendNow();
    return;
  }
  if (blockUncheckable()) return;

  const wasShowingValues = viewValues.value;
  const normalized = normalizeTokenForms(draft.value);
  if (normalized !== draft.value) draft.value = normalized;

  await prepareSendCheck();

  const hasTokens = parseTokens(draft.value).length > 0;
  const hasPii = openHitCount.value > 0;
  const hasOffers = offerSpans.value.length > 0;
  const needsReview =
    hasTokens || hasPii || hasOffers || wasShowingValues || !session?.tokenSendAck;

  if (needsReview && viewValues.value) {
    viewValues.value = false;
  }

  if (hasPii) {
    privacySendOpen.value = true;
    privacySendStep.value = 1;
    return;
  }

  if (needsReview) {
    pendingTokenSend.value = true;
    return;
  }

  await deliverSendNow();
}

/** После явного подтверждения — только щит по open-ПД, без повторного баннера. */
async function sendNow(): Promise<void> {
  if (blockUncheckable()) return;
  if (await gatePrivacySend()) return;
  await deliverSendNow();
}

async function onPrivacySendPlain(): Promise<void> {
  if (confirmPlainSend.value) {
    privacySendStep.value = 2;
    return;
  }
  privacySendOpen.value = false;
  privacySendStep.value = 1;
  await deliverSendNow();
}

async function onPrivacyConfirmPlain(): Promise<void> {
  privacySendOpen.value = false;
  privacySendStep.value = 1;
  await deliverSendNow();
}

/** Пассивное прослушивание сессии: подобрать ответ хода, начатого до перезапуска. */
const { listenTurn } = useTurnListen({
  activeSessionId,
  autoSpeak,
  t,
  listen: listenToAgent,
  getAgentKey,
  patchTurn,
  appendStream,
  appendMessage,
  removeMessageByServerId,
  storedContent,
  spokenContent,
  showNotice,
  collectIncoming,
  recordCall,
  refreshUsage,
  speak,
});


const callLimit = computed(() => activeAgent.value?.settings.callLimit ?? 0);

const limitLabel = computed(() => {
  if (callLimit.value <= 0) return "";
  return t("chat.usage", { used: usedToday.value, limit: callLimit.value });
});

/**
 * Кто именно печатает: имя агента, иначе нейтральное «Агент».
 * Пометка (LLM) — только для прямого OpenAI-совместимого подключения к модели,
 * а не для агента (Pico WS / HTTP JSON): там работает агент, не «модель».
 */
const isLlmAgent = computed(() => capabilitiesOf(activeAgent.value).llm);

const typingLabel = computed(() =>
  t(isLlmAgent.value ? "chat.typing.llm" : "chat.typing", {
    name: activeAgent.value?.name?.trim() || t("chat.agent"),
  }),
);

/** Писать можно сразу: сессия создастся при первом «Отправить». */
const composerPlaceholder = computed(() =>
  isTokenSession(activeSession.value)
    ? t("chat.tokens.composerPlaceholder")
    : t("chat.composerPlaceholder", {
        name: activeAgent.value?.name?.trim() || t("chat.agent"),
      }),
);

const canSend = computed(
  () =>
    (agents.value.length > 0 || Boolean(props.peopleRoom)) &&
    (draft.value.trim().length > 0 ||
      pendingImages.value.length > 0 ||
      pendingDocs.value.length > 0),
);

/** Композер активен, как только есть хотя бы один агент или открыта комната людей. */
const composerDisabled = computed(() => agents.value.length === 0 && !props.peopleRoom);

/** В канале композер предлагает только модели из перечня вовлечения. */
const composerAgents = computed(() => {
  const gate = props.channelGate;
  if (!gate) return agents.value;
  const allowed = new Set(gate.engage.map((entry) => entry.memberId));
  return agents.value.filter((agent) => allowed.has(agent.id));
});

const PEOPLE_ROOM_POLL_MS = 4000;

const mentionTargets = computed<MentionTarget[]>(() => {
  const people = (props.mentionPeople ?? []).map((person) => ({
    id: person.id,
    name: person.name,
    kind: "person" as const,
  }));
  let modelAgents = composerAgents.value;
  if (props.roomModelIds) {
    const allowed = new Set(props.roomModelIds);
    modelAgents = agents.value.filter((agent) => allowed.has(agent.id));
  } else if (!props.channelGate) {
    const current = activeAgent.value;
    modelAgents = current ? [current] : [];
  }
  const models = modelAgents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    kind: contactKindOf(agent.protocol),
  }));
  return [...people, ...models];
});

const {
  mentionOpen,
  mentionIndex,
  mentionItems,
  syncMention,
  closeMention,
  chooseMention,
} = useRoomMentions(composerField, mentionTargets);

const dictationMessage = computed(() => {
  if (!dictationError.value) return "";
  if (
    dictationError.value === "not-allowed" ||
    dictationError.value === "service-not-allowed" ||
    dictationError.value === "audio-capture"
  ) {
    return t("chat.dictateError.notAllowed");
  }
  return t("chat.dictateError.network");
});

async function refreshUsage(): Promise<void> {
  const agent = activeAgent.value;
  if (!agent) {
    usedToday.value = 0;
    return;
  }
  usedToday.value = await getCallCount(agent.id);
}

watch([agentId, activeSessionId, agents], refreshUsage, { immediate: true });

/**
 * Растущее поле ввода: ровно столько строк, сколько занял текст (потолок — 4).
 *
 * Замер не должен сбрасывать выделение: иначе плашка добавления токена
 * закрывается в тот же жест, которым её открыли.
 */
/**
 * Сколько строк нужно полю на самом деле.
 *
 * Рост идёт ровно на одну строку за перенос: если на высоте строки меньше
 * текст ещё помещается целиком, лишняя строка не нужна. Высоту на время
 * проверки меняем, окончательную ставит autoGrow.
 */
watch(draft, () => {
  saveDraftSoon();
  if (draftFromField) {
    // Источник — само поле: набранный текст важнее канонического написания.
    draftFromField = false;
  } else {
    syncComposerField();
    // Черновик переписали программно — облачко тапа про старый фрагмент.
    const pick = fieldPick.value;
    if (pick && draft.value.slice(pick.start, pick.end) !== pick.text) fieldPick.value = null;
  }
  void autoGrow();
}, { flush: "pre" });

// Переключили «значения ⇄ токены» — поле показывает то же, что и лента.
watch(displayValues, () => {
  syncComposerField();
  void autoGrow();
});

/** Облачко тапа стоит над словом: пересчитываем, когда поле или фрагмент меняются. */
watch(fieldPick, () => void placeFieldPick(), { flush: "post" });

/** Облачко ленты переезжает вместе с подсветкой и гаснет, если её больше нет. */
watch([displayValues, composerTall, composerCollapsed], () => {
  if (fieldPick.value) void placeFieldPick();
}, { flush: "post" });

/** «Свернуть» поле: облачко подсказки над ним больше не нужно. */
function onComposerCollapse(): void {
  fieldPick.value = null;
  fieldPickAnchor.value = null;
}

/** Кнопка «Очистить» сверху левой колонки: только когда поле выросло до трёх строк. */
function clearComposer(): void {
  draft.value = "";
  resetPrivacyCheck();
  error.value = "";
  // Поле вернулось к одной строке — ручное растяжение больше не нужно.
  composerManualHeight.value = null;
  composerCollapsed.value = false;
  clearSelection();
  void autoGrow();
  void nextTick(() => composerEl.value?.focus());
}

/** «Новый диалог» — просто чистый лист: запись в БД появится после первой отправки. */
/** Токены пустого диалога становятся токенами только что созданной сессии. */
async function claimPendingTokens(sessionId: string): Promise<void> {
  const ids = pendingSessionTokenIds.value;
  pendingSessionTokenIds.value = [];
  for (const id of ids) {
    const entry = tokenEntries.value.find((item) => item.id === id);
    if (!entry || entry.shared || entry.sessionId) continue;
    await saveToken({
      id: entry.id,
      name: entry.name,
      value: entry.value,
      note: entry.note,
      variants: entry.variants,
      caseSensitive: entry.caseSensitive,
      sessionId,
      shared: false,
    });
  }
}

const pendingCreatedTitle = ref("");

function newSession(): void {
  pendingSessionTokenIds.value = [];
  if (!agentId.value && agents.value.length > 0) {
    agentId.value = agents.value[0].id;
  }
  if (!agentId.value) return;
  const intent = consumeCreateIntent();
  pendingCreatedTitle.value = intent.title;
  pendingTokenMode.value = intent.protectedChat;
  error.value = "";
  notice.value = "";
  stopDictation();
  clearMessages();
  restoreDraft(null);
  historyOpen.value = false;
  // Новый диалог — сразу к вводу: не заставляем искать поле на телефоне.
  if (compact.value) composerOpen.value = true;
  void nextTick(() => composerEl.value?.focus());
}

async function openSession(id: string): Promise<void> {
  stopDictation();
  // Диалог всегда открываем с конца: прошлые «листания вверх» не переносим.
  stickBottom.value = true;
  await loadMessages(id);
  // Диалог может принадлежать другому агенту: шапка, подписи и стандартные
  // сообщения должны показывать его агента, а не выбранного ранее.
  const target = sessions.value.find((s) => s.id === id);
  if (target && target.agentId !== agentId.value) agentId.value = target.agentId;
  else if (!target && props.preferAgentId) agentId.value = props.preferAgentId;
  // Активный проект следует за открытым диалогом: шапка и «+» показывают,
  // где мы находимся, а диалог без проекта честно переключает на «Без проекта».
  if (target) {
    setActiveProject(target.projectId ?? null);
    // Серверный диалог без проекта: «+» и первая реплика остаются на том же
    // сервере. Локальный диалог снимает серверный контекст.
    setActiveServer(target.projectId ? null : target.serverRef ?? null);
  }
  restoreDraft(id);
  rememberTab(id);
  historyOpen.value = false;
  // Открываем диалог на последних сообщениях, а не на первых.
  await scrollToBottom(true);
  settleToBottom();
  void resumePending(id);
}

/** Последний агент запоминается, чтобы после перезагрузки открыть его диалог. */

function rememberAgent(id: string): void {
  try {
    localStorage.setItem(AGENT_STORAGE_KEY, id);
  } catch {
    // Приватный режим или отключённое хранилище — не критично.
  }
}

function savedAgentId(): string {
  try {
    return localStorage.getItem(AGENT_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Последняя сессия выбранного агента — по времени обновления. */
async function openLastSession(forAgent = agentId.value): Promise<void> {
  const list = sessions.value.filter((s) => s.agentId === forAgent);
  if (list.length === 0) {
    clearMessages();
    restoreDraft(null);
    return;
  }
  const last = [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  stickBottom.value = true;
  await loadMessages(last.id);
  restoreDraft(last.id);
  // После перезагрузки и смены агента диалог тоже открывается с конца.
  await scrollToBottom(true);
  settleToBottom();
  void resumePending(last.id);
}

/**
 * Догон незавершённого хода.
 *
 * 1. Сначала слушаем сессию: сервер отдаёт кадры всем соединениям, поэтому
 *    закрытое приложение подбирает ответ без повторной отправки.
 * 2. Ничего не пришло — ход потерян: повторяем исходный текст (как раньше),
 *    но только если ответа после этой реплики в истории ещё нет.
 */
async function resumePending(sessionId: string): Promise<void> {
  // Один догон на диалог: занятость и повторный вход стережёт раннер.
  await runner.withResume(sessionId, () => runResume(sessionId));
}

/**
 * Тело догона. Что делать — решает `planResume` (чистое правило без сети),
 * здесь только исполнение: слушаем сессию, при необходимости повторяем текст.
 */
async function runResume(sessionId: string): Promise<void> {
  const pending = pendingTurnFor(sessionId);
  const session = sessions.value.find((s) => s.id === sessionId);
  const agent = session && agents.value.find((a) => a.id === session.agentId);
  if (!session || !agent?.sealedKey || !pending) return;
  const list = await listMessages(sessionId);
  const plan = planResume(list, pending, Date.now());
  if (plan === "skip") return;
  // Ответ уже в истории — догонять нечего.
  if (plan === "answered") {
    forgetPendingTurn(sessionId, pending.text);
    return;
  }
  // Реплику повторять можно только если её текст нашёлся в истории: иначе
  // это дубль в контексте модели. Но послушать сессию можно и без повтора.
  const canResend = plan === "listen_and_resend";
  openTurn(sessionId);
  patchTurn(sessionId, { startedAt: pending.at });
  if (sessionId === activeSessionId.value) notice.value = t("chat.resumeTurn");
  const history = historyFor(list);
  let answered = false;
  let alive = false;
  const deadline = Date.now() + RESUME_LISTEN_MAX_MS;
  try {
    while (!answered && Date.now() < deadline) {
      const outcome = await listenTurn(session, agent, history, RESUME_LISTEN_MS, pending.at, true);
      if (outcome === "answered") {
        answered = true;
        break;
      }
      if (outcome === "silent") break;
      alive = true;
    }
  } finally {
    closeTurn(sessionId);
    if (sessionId === activeSessionId.value) notice.value = "";
  }
  if (answered) {
    forgetPendingTurn(sessionId, pending.text);
    return;
  }
  // Ход жив, но ещё думает — повторно не отправляем, догоним в следующий раз.
  if (alive) return;
  // Текст реплики в истории не нашёлся — повтор дал бы дубль в контексте.
  if (!canResend) return;
  await runExchange(session, agent, forAgent(pending.text, { agent, sessionId: session.id }), [], history);
}

/** Справочник мог измениться в другом окне: читаем заново, но не пачкой. */
let tokenReloadTimer = 0;

function reloadTokens(): void {
  window.clearTimeout(tokenReloadTimer);
  tokenReloadTimer = window.setTimeout(() => {
    void loadTokens().catch(() => undefined);
  }, 50);
}

/** Вернулись на вкладку — справочник заново и незавершённый ход. */
function onVisibility(): void {
  if (document.visibilityState !== "visible") return;
  reloadTokens();
  const id = activeSessionId.value;
  if (id) void resumePending(id);
}

function onChatFocus(): void {
  reloadTokens();
}

/** Пауза перед самостоятельным догоном после обрыва связи. */
const LINK_RETRY_MS = 15_000;
let linkRetryTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Обрыв связи — не ошибка, а пауза: через несколько секунд сами пробуем
 * подобрать ход (сервер копит кадры сессии). Не вышло — догон повторится
 * при возврате на вкладку или при появлении сети.
 */
function scheduleLinkRetry(sessionId: string): void {
  if (linkRetryTimer) clearTimeout(linkRetryTimer);
  linkRetryTimer = setTimeout(() => {
    linkRetryTimer = null;
    if (!online.value) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    void resumePending(sessionId);
  }, LINK_RETRY_MS);
}

// Агент выбран (вручную или автоматически) — поднимаем его последний диалог.
// Диалоги могут читаться ещё с холодного старта: тогда ждём `sessionsLoaded`.
watch(agentId, async (id) => {
  if (!id) return;
  rememberAgent(id);
  if (props.startNew) return;
  if (props.openSessionId) {
    if (activeSessionId.value !== props.openSessionId) await openSession(props.openSessionId);
    return;
  }
  if (activeSession.value?.agentId === id) return;
  if (!sessionsLoaded.value) return;
  await openLastSession(id);
});

// Диалоги прочитались позже, чем выбрался агент — иначе лента остаётся пустой.
watch(sessionsLoaded, (loaded) => {
  if (props.startNew || props.openSessionId) return;
  if (
    !shouldOpenLastSession({
      agentId: agentId.value,
      sessionsLoaded: loaded,
      activeSessionId: activeSessionId.value,
    })
  ) {
    return;
  }
  void openLastSession(agentId.value);
});

/** Ключ последнего открытия из оболочки. Повтор того же чата без смены ключа не перечитываем. */
let appliedChatKey = "";
let shellApplied = false;
watch(
  () => [props.openSessionId, props.startNew, props.preferAgentId, props.chatKey, sessionsLoaded.value] as const,
  ([sessionId, startNew, preferAgentId, chatKey, loaded]) => {
    if (!loaded) return;
    // Ушли к списку: ленту оболочка уже очистила, ход в фоне не трогаем.
    if (!sessionId && !startNew) return;
    if (preferAgentId && agents.value.some((agent) => agent.id === preferAgentId)) {
      agentId.value = preferAgentId;
    }
    const reopen = !shellApplied || chatKey !== appliedChatKey;
    shellApplied = true;
    appliedChatKey = chatKey;
    if (sessionId) {
      // Первая реплика только что создала этот же диалог — ленту не перечитываем.
      if (!reopen && activeSessionId.value === sessionId) return;
      void openSession(sessionId).then(() => focusFoundMessage());
      return;
    }
    if (startNew && reopen) newSession();
  },
  { immediate: true },
);

watch(
  () => [props.focusMessageId, props.focusRemoteId] as const,
  () => {
    void focusFoundMessage();
  },
);

// Открытый диалог попадает в полоску вкладок над чатом.
// Смена диалога — читаем с конца, даже если в прошлом листали вверх.
watch(activeSessionId, (id) => {
  stickBottom.value = true;
  if (id) rememberTab(id);
  // Открыли настоящий диалог — намерение «токеновый новый диалог» больше не нужно.
  if (id) pendingTokenMode.value = false;
  if (id) pendingTokenView.value = "values";
  if (id) pendingAliases.value = [];
  // Диалог сменился — забранная реплика возвращается в свою ленту.
  if (lifted.value && lifted.value.message.sessionId !== id) lifted.value = null;
  // Таблица соответствий относится к прежнему диалогу — закрываем.
  tokenSheetOpen.value = false;
  // Подтверждение отправки и выделение — тоже только для прежнего диалога.
  pendingTokenSend.value = false;
  clearSelection();
  void scrollToBottom(true);
});

// Один агент в списке — выбираем сразу, чтобы можно было писать без настройки.
// Несколько — поднимаем агента, с которым работали в прошлый раз.
watch(
  agents,
  (list) => {
    if (agentId.value || list.length === 0) return;
    const saved = savedAgentId();
    const preferred = list.find((a) => a.id === saved) ?? (list.length === 1 ? list[0] : null);
    if (preferred) agentId.value = preferred.id;
  },
  { immediate: true },
);

/** Положить в поле текст с токенами и вернуть каждому вхождению свою форму. */
function showTokenText(text: string, saved?: readonly string[] | null): void {
  assignForms(tokenForms, text, preferForms(saved, contextForms(text)));
  draft.value = text;
}

/** Забрать содержимое композера в полезную нагрузку (поле очищается). */
function takeComposer(): ComposerPayload | null {
  // В историю и очередь — канон ⟦…⟧, не [[…]]/{{…}}.
  const text = normalizeTokenForms(draft.value).trim();
  const images = pendingImages.value;
  const docs = pendingDocs.value;
  if (!text && images.length === 0 && docs.length === 0) return null;
  // Формы снимаем до очистки поля: номера вхождений считаются по этому тексту.
  const forms = formsOf(tokenForms, text);
  draft.value = "";
  resetPrivacyCheck();
  // Отправили — поле снова в одну строку, ручное растяжение не держим.
  composerManualHeight.value = null;
  composerCollapsed.value = false;
  tokenTrigger.value = null;
  clearPending();
  // Чипы уходят вместе с репликой: в историю они не пишутся.
  const context = contextChips.value;
  contextChips.value = [];
  contextStates.value = {};
  // Черновик ушёл в отправку — сохранённую копию убираем, ввод на телефоне прячем.
  writeText(draftKey(activeSessionId.value), "");
  closeComposer();
  void autoGrow();
  return { text, images, docs, forms, context };
}

/** Заголовок нового диалога — первая строка реплики. */
function sessionTitle(text: string): string {
  const named = pendingCreatedTitle.value.trim();
  if (named) return named.slice(0, 60);
  const line = (text || "").split("\n")[0].slice(0, 60).trim();
  return line || t("chat.newDialogTitle");
}

/**
 * Применить защищённый режим к созданной записи: намерение «новый диалог
 * в защищённом режиме» или требование подключения агента.
 */
async function applyPendingTokenMode(sessionId: string, agent?: Agent | null): Promise<void> {
  const required = pendingTokenMode.value
    || (agent ? agentRequiresTokens(agent) : agentTokenOnly.value);
  // Вид ленты, выбранный до создания записи: по умолчанию значения.
  const view = pendingTokenView.value;
  pendingTokenMode.value = false;
  pendingTokenView.value = "values";
  if (!required) return;
  try {
    await setSessionTokenMode(sessionId, true);
    // Человек переключил «Показать токены» ещё в «Новом диалоге» — сохраняем.
    if (view === "tokens") await setSessionTokenView(sessionId, "tokens");
  } catch {
    // Режим не критичен для отправки: значения всё равно уходят токенами.
  }
}

/** Создать диалог под реплику и открыть его (экран и так был пустым). */
async function startSession(text: string): Promise<string | undefined> {
  const agent = activeAgent.value;
  if (!agent) return undefined;
  const created = await createSessionForDraft(
    agent.id,
    sessionTitle(isTokenSession(null) ? forAgent(text) : text),
  );
  pendingCreatedTitle.value = "";
  for (const alias of pendingAliases.value) {
    await setSessionTokenAlias(created.id, alias.name, alias.source);
  }
  pendingAliases.value = [];
  await claimPendingTokens(created.id);
  await applyPendingTokenMode(created.id, agent);
  await loadMessages(created.id);
  return created.id;
}

/**
 * Клавиши композера: Shift+Enter / Ctrl+Enter / Cmd+Enter — отправить,
 * простой Enter — перенос строки (решение Сергея, 20.11.2026).
 */
const { onComposerKey } = useComposerKeys({
  onEscape: () => {
    if (!tokenTrigger.value) return false;
    tokenTrigger.value = null;
    return true;
  },
  // Enter — перенос строки. После него выделение в поле сдвигается, и плашка
  // должна пересчитаться на новом месте, а не остаться на прежнем.
  onLineBreak: () => onComposerSelectSoon(),
  onSend: () => void send(),
});

function onComposerInputMention(event: Event): void {
  onComposerInput(event);
  const field = event.target as HTMLTextAreaElement;
  syncMention(field.selectionStart ?? field.value.length);
}

function chooseMentionTarget(id: string): void {
  const target =
    mentionItems.value.find((item) => item.id === id) ??
    mentionTargets.value.find((item) => item.id === id);
  if (!target) return;
  const next = chooseMention(target);
  setDraftFromField(next);
  void nextTick(() => composerEl.value?.focus());
}

function onComposerKeyMention(event: KeyboardEvent): void {
  if (mentionOpen.value && mentionItems.value.length > 0) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      mentionIndex.value = (mentionIndex.value + 1) % mentionItems.value.length;
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      mentionIndex.value = (mentionIndex.value - 1 + mentionItems.value.length) % mentionItems.value.length;
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const item = mentionItems.value[mentionIndex.value];
      if (item) chooseMentionTarget(item.id);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMention();
      return;
    }
  }
  onComposerKey(event);
}

let peoplePoll: ReturnType<typeof setInterval> | null = null;

watch(
  () => [props.peopleRoom?.roomId, activeSessionId.value] as const,
  () => {
    if (peoplePoll) clearInterval(peoplePoll);
    peoplePoll = null;
    if (!props.peopleRoom) return;
    void pullPeopleRoom();
    peoplePoll = setInterval(() => void pullPeopleRoom(), PEOPLE_ROOM_POLL_MS);
  },
  { immediate: true },
);

onUnmounted(() => {
  if (peoplePoll) clearInterval(peoplePoll);
});

/** Отправить реплику из очереди немедленно: текущий ход прерывается. */
/** Вернуть реплику из очереди в поле ввода — её можно поправить. */
async function editQueued(id: string): Promise<void> {
  const item = queue.value.find((q) => q.id === id);
  if (!item) return;
  removeQueued(id);
  // Правка — в том диалоге, куда реплика адресована.
  if (
    item.sessionId &&
    item.sessionId !== activeSessionId.value &&
    sessions.value.some((s) => s.id === item.sessionId)
  ) {
    await loadMessages(item.sessionId);
  }
  showTokenText(item.text, item.forms);
  pendingImages.value = [...pendingImages.value, ...item.images];
  pendingDocs.value = [...pendingDocs.value, ...item.docs];
  void autoGrow();
  void nextTick(() => composerEl.value?.focus());
}

/** Взять следующую реплику очереди и отправить. */

/** Проверка дневного лимита вызовов; false — отправлять нельзя. */
async function withinLimit(agent: Agent): Promise<boolean> {
  const gate = props.channelGate;
  if (gate) {
    const spentMember = gate.spentByMember[agent.id] ?? { tokens: 0, money: 0, calls: 0 };
    const entry = gate.engage.find((item) => item.memberId === agent.id);
    const block = channelBlock({
      engage: gate.engage,
      agentId: agent.id,
      roomCap: gate.roomCap,
      memberCap: memberCapOf(entry, agent.settings.callLimit),
      spentRoom: gate.spentRoom,
      spentMember,
      moneyUnknown: gate.moneyUnknown,
    });
    if (block === "engage") {
      error.value = t("chat.error.engageDenied");
      return false;
    }
    if (block === "cap") {
      error.value = t("chat.error.roomCap");
      return false;
    }
  }
  if (agent.protocol === "model_pool" || agent.protocol === "model_mix") {
    if (await hasOpenSlot(agent, agents.value)) return true;
    error.value = t("chat.error.modelsExhausted");
    return false;
  }
  const limit = agent.settings.callLimit;
  if (limit <= 0) return true;
  if (await canCall(agent.id, limit)) return true;
  error.value = t("chat.error.limitReached", { limit });
  await refreshUsage();
  return false;
}

/** Скачать входящие изображения и превратить их в миниатюры для истории. */
async function collectIncoming(
  agent: Agent,
  key: string,
  list: TransportAttachment[],
): Promise<MessageAttachment[]> {
  if (list.length === 0) return [];
  const result: MessageAttachment[] = [];
  for (const item of list) {
    // Сервер может не прислать `kind` (старые версии) — тогда это изображение.
    const kind = item.kind ?? "image";
    if (kind === "file") {
      // Документ: байты не тянем, в истории остаются имя, размер и путь.
      result.push(fileAttachmentFromIncoming({ ...item, kind }));
      continue;
    }
    try {
      const blobUrl = await fetchMediaBlob(agent.address, key, item.url);
      result.push(
        await attachmentFromBlobUrl(blobUrl, item.url, {
          name: item.filename,
          mime: item.contentType,
        }),
      );
    } catch {
      attachError.value = t("chat.attachIncomingError");
    }
  }
  return result;
}

/**
 * «Повторить ответ»: удаляет ответ и всё, что после него, и отправляет
 * последнюю реплику пользователя заново. Вложения из истории не повторяются —
 * в IndexedDB лежит только миниатюра.
 */
function regenerate(m: Message): void {
  // Перегенерировать можно, только если свободен диалог этого сообщения.
  if (isBusySession(m.sessionId)) return;
  const index = messages.value.findIndex((item) => item.id === m.id);
  // Регенерация стирает хвост диалога — спрашиваем, если терять есть что.
  if (index >= 0 && index < messages.value.length - 1) {
    confirmRegenerateId.value = m.id;
    return;
  }
  void runRegenerate(m);
}

async function runRegenerate(m: Message): Promise<void> {
  if (isBusySession(m.sessionId)) return;
  // Повторяем ответ только в том диалоге, которому принадлежит сообщение.
  const session = sessions.value.find((s) => s.id === m.sessionId);
  const agent = agents.value.find((a) => a.id === session?.agentId);
  if (!session || !agent) {
    error.value = t("chat.error.noSession");
    return;
  }
  if (!agent.sealedKey) {
    error.value = t("chat.error.noKey");
    return;
  }

  const index = messages.value.findIndex((item) => item.id === m.id);
  let prompt = "";
  for (let i = index - 1; i >= 0; i--) {
    if (messages.value[i].role === "user") {
      prompt = messages.value[i].content;
      break;
    }
  }
  if (!prompt) {
    error.value = t("chat.error.noPrompt");
    return;
  }

  error.value = "";
  notice.value = "";
  if (!(await withinLimit(agent))) return;
  await deleteMessagesFrom(session.id, m.createdAt);
  const visible = session.id === activeSessionId.value;
  const history = historyFor(visible ? messages.value : await listMessages(session.id));
  await runExchange(session, agent, forAgent(prompt, { agent, sessionId: session.id }), [], history);
}

function stop(): void {
  const id = activeSessionId.value;
  if (id) stopTurn(id);
}

/**
 * Остановить ход одного диалога: сначала просим сервер прекратить генерацию
 * (закрытие сокета её не рвёт), затем обрываем локальный запрос.
 */
function stopTurn(sessionId: string): void {
  const turn = turnOf(sessionId);
  if (!turn || turn.stopping) return;
  const session = sessions.value.find((s) => s.id === sessionId);
  const agent = session ? agents.value.find((a) => a.id === session.agentId) : undefined;
  patchTurn(sessionId, { stoppedByUser: true, stopping: true });
  void (async () => {
    try {
      if (agent) {
        const key = await getAgentKey(agent);
        await cancelAgentTurn(agent, key, sessionId);
      }
    } catch {
      // Отмена на сервере вспомогательная — локальный обрыв делаем всё равно.
    } finally {
      patchTurn(sessionId, { stopping: false });
      turnOf(sessionId)?.controller?.abort();
    }
  })();
}

/**
 * Клик по своей реплике забирает её в поле ввода. Кнопки, картинки и
 * выделенный текст не перехватываем — там свои действия.
 */
/** HTML реплики: подписи кнопок кода и таблиц берём из текущей локали. */
const uiLabels = computed(() => markdownLabels(t));

/**
 * Делегированный клик по markdown: кнопка «Копировать» в шапке блока кода.
 * Копирование не критично — при отказе браузера молчим, текст на экране есть.
 */
async function onMarkdownClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement | null;
  // Команда-ссылка внутри текста (gena-cmd): клик отправляет её в чат.
  const cmd = target?.closest?.(".md-cmd") as HTMLElement | null;
  const cmdValue = cmd?.dataset?.cmd ?? "";
  if (cmdValue) {
    event.preventDefault();
    event.stopPropagation();
    clearFeedSelection();
    sendQuick(cmdValue);
    return;
  }
  const mark = target?.closest?.(".md-token, .md-offer") as HTMLElement | null;
  const host = mark?.closest?.("[data-message-id]") as HTMLElement | null;
  const messageId = host?.dataset?.messageId ?? "";
  if (mark && messageId && openChatMark(mark, messageId)) {
    event.preventDefault();
    event.stopPropagation();
    clearFeedSelection();
    return;
  }
  const tableTool = target?.closest(".md-table__tool");
  if (tableTool instanceof HTMLElement) {
    event.preventDefault();
    event.stopPropagation();
    const table = tableTool.closest(".md-table")?.querySelector("table");
    if (!(table instanceof HTMLTableElement)) return;
    const rows = [...table.rows].map((row) =>
      [...row.cells].map((cell) => (cell.textContent ?? "").replace(/\s+/g, " ").trim()),
    );
    if (tableTool.classList.contains("md-table__copy")) {
      const text = toTsv(rows);
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else copyFallback(text);
      } catch {
        copyFallback(text);
      }
      tableTool.classList.add("md-table__tool--done");
      window.setTimeout(() => tableTool.classList.remove("md-table__tool--done"), 1400);
      return;
    }
    const file = tableTool.classList.contains("md-table__xlsx")
      ? { name: "table.xlsx", blob: xlsxBlob(rows) }
      : { name: "table.csv", blob: new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }) };
    downloadBlob(file.name, file.blob);
    return;
  }
  const button = target?.closest(".md-code__copy");
  if (!(button instanceof HTMLElement)) return;
  event.preventDefault();
  event.stopPropagation();
  const code = button.closest(".md-code")?.querySelector("code")?.textContent ?? "";
  if (!code) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
    } else {
      copyFallback(code);
    }
    button.classList.add("md-code__copy--done");
    window.setTimeout(() => button.classList.remove("md-code__copy--done"), 1400);
  } catch {
    copyFallback(code);
  }
}

function copyFallback(text: string): void {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  document.body.removeChild(area);
}

function onMessageClick(event: MouseEvent, m: Message): void {
  if (m.role !== "user" || m.kind) return;
  if (event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, a, img, summary, details, textarea, input, .md-code, .md-table, pre, code")) return;
  if (window.getSelection()?.toString()) return;
  // Иначе тап всплывёт к ленте и сразу закроет только что открытое поле.
  event.stopPropagation();
  startEdit(m);
}

/**
 * Забрать свою реплику в поле ввода: из ленты она убирается, отправка создаст
 * новое сообщение, а «Отмена» вернёт её на прежнее место (решение Сергея, 20.11.2026).
 */
function startEdit(m: Message): void {
  if (m.role !== "user" || m.kind) return;
  if (lifted.value?.message.id === m.id) return;
  const previous = lifted.value;
  // Второй перенос без отмены: первая реплика возвращается в ленту.
  const draftBefore = previous ? previous.draftBefore : draft.value;
  const draftForms = previous ? previous.draftForms : formsOf(tokenForms, draft.value);
  lifted.value = { message: m, draftBefore, draftForms };
  showTokenText(m.content, keptForms(m.id));
  error.value = "";
  notice.value = "";
  // «Редактировать» открывает поле ввода сразу на любой ширине: на телефоне
  // оно свёрнуто в док, без этого реплика уходила в невидимый композер.
  openComposer();
  void nextTick(() => {
    void autoGrow();
    // Поле открылось не мгновенно (v-if + анимация дока) — фокус ставим ещё раз.
    window.setTimeout(() => {
      if (!composerOpen.value) return;
      const el = composerEl.value;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }, 60);
  });
}

/** Отмена переноса: реплика возвращается в ленту, поле — как было до переноса. */
function cancelLift(): void {
  const current = lifted.value;
  if (!current) return;
  lifted.value = null;
  showTokenText(current.draftBefore, current.draftForms);
  void autoGrow();
}

/** Реплика ушла заново — прежнее сообщение из истории и контекста убираем. */
async function dropLifted(): Promise<void> {
  const current = lifted.value;
  if (!current) return;
  lifted.value = null;
  await removeMessage(current.message);
}

async function retry(): Promise<void> {
  if (busy.value || !lastText.value) return;
  showTokenText(lastText.value, null);
  await send();
}

/** Автоотправка после паузы в диктовке. Сбрасывается тапом по полю ввода. */
const SILENCE_MS = 3_000;
let voiceAutoSend = false;
let silenceTimer = 0;

/** Снимок для правила автоотправки: режим, диктовка, текст. */
function voiceSendState(): VoiceSendState {
  return {
    protectedMode: isTokenSession(activeSession.value),
    listening: dictationListening.value,
    armed: voiceAutoSend,
    hasText: draft.value.trim().length > 0,
  };
}

function clearSilenceTimer(): void {
  window.clearTimeout(silenceTimer);
  silenceTimer = 0;
}

/** Тап по полю (или по кнопке, которая его открывает) — не отправлять самим. */
function holdVoiceSend(): void {
  voiceAutoSend = false;
  clearSilenceTimer();
}

function armSilenceSend(): void {
  clearSilenceTimer();
  if (!canAutoSend(voiceSendState())) return;
  silenceTimer = window.setTimeout(() => {
    silenceTimer = 0;
    // Состояние читаем заново: режим могли включить или текст стереть,
    // пока шла пауза.
    if (!canAutoSend(voiceSendState())) return;
    voiceAutoSend = false;
    stopDictation();
    void send();
  }, SILENCE_MS);
}

function onDictateToggle(): void {
  if (dictationListening.value) {
    voiceAutoSend = false;
    clearSilenceTimer();
  } else {
    voiceAutoSend = true;
  }
  toggleDictation(draft);
  void autoGrow();
}

watch(draft, () => {
  if (dictationListening.value) armSilenceSend();
});

watch(dictationListening, (listening) => {
  if (!listening) clearSilenceTimer();
});

/**
 * Копирование из чата кладёт в буфер ровно то, что сейчас на экране.
 *
 * Показаны значения — уходит текст. Показаны ⟦токены⟧ — уходят ⟦токены⟧.
 * HTML с именами не прикладываем: иначе вставка тащит скрытую разметку.
 */
function onChatCopy(event: ClipboardEvent): void {
  if (!event.clipboardData) return;
  const target = event.target;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? start;
    if (end <= start) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", target.value.slice(start, end));
    return;
  }
  const selected = window.getSelection?.();
  if (!selected || selected.isCollapsed) return;
  const text = selected.toString();
  if (!text) return;
  event.preventDefault();
  event.clipboardData?.setData("text/plain", text);
}

async function copyText(id: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedId.value = id;
    window.setTimeout(() => {
      if (copiedId.value === id) copiedId.value = "";
    }, 1500);
  } catch {
    // Буфер обмена недоступен (нет разрешения) — молча пропускаем.
  }
}

const CHAT_SPEECH_ID = "chat";

/** Сообщение, внутри которого стоит курсор или выделение. */
function cursorMessageId(): string {
  const sel = window.getSelection?.();
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    const node = sel.getRangeAt(0).startContainer;
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
    const host = element?.closest?.("[data-message-id]") as HTMLElement | null;
    const id = host?.dataset.messageId ?? "";
    if (id) return id;
  }
  if (sel && sel.rangeCount > 0) {
    const node = sel.anchorNode;
    const element = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
    const host = element?.closest?.("[data-message-id]") as HTMLElement | null;
    const id = host?.dataset.messageId ?? "";
    if (id) return id;
  }
  return feedSelection.value?.messageId ?? "";
}

/** Озвучить ленту с сообщения под курсором до конца. Без курсора — с начала. */
function speakChat(): void {
  if (speakingId.value === CHAT_SPEECH_ID) {
    stopSpeaking();
    return;
  }
  const list = feed.value.filter((m) => m.kind !== "thought" && m.content.trim());
  const fromId = cursorMessageId();
  const start = fromId ? list.findIndex((m) => m.id === fromId) : 0;
  const slice = list.slice(start < 0 ? 0 : start);
  const parts = slice.map((m) => spokenContent(m.content, m.id));
  if (liveStreaming.value.trim()) parts.push(spokenContent(liveStreaming.value));
  if (parts.length === 0) return;
  speakParts(CHAT_SPEECH_ID, parts);
}


/** Идёт смена режима гостя — кнопка в шапке не мигает двойным нажатием. */
const guestModeBusy = ref(false);
/** Диалог на сервере, который я создал: гость пишет или только смотрит. */
const canToggleGuestMode = computed(
  () => Boolean(activeSession.value?.serverId && activeSession.value?.serverOwned),
);

async function toggleGuestMode(): Promise<void> {
  const session = activeSession.value;
  if (!session?.serverId || !session.serverOwned || guestModeBusy.value) return;
  const next: "all" | "view" = session.continuation === "view" ? "all" : "view";
  guestModeBusy.value = true;
  serverNotice.value = "";
  try {
    const updated = await setSessionContinuation(session.id, next);
    const index = sessions.value.findIndex((item) => item.id === updated.id);
    if (index >= 0) sessions.value[index] = updated;
    serverNotice.value =
      t("access.continuation") + ": " + (next === "view" ? t("access.read") : t("access.write"));
  } catch (e) {
    serverNotice.value = describeError(e);
  } finally {
    guestModeBusy.value = false;
  }
}

/** Диалог, у которого сейчас правят теги; null — окно закрыто. */
const tagsTarget = ref<Session | null>(null);

/** Все теги приложения — подсказки в редакторе. */
const allTags = computed(() => collectTags(sessions.value));

async function saveTags(tags: string[]): Promise<void> {
  const target = tagsTarget.value;
  tagsTarget.value = null;
  if (!target) return;
  await setSessionTags(target.id, tags);
}

async function removeDialog(sessionId: string): Promise<void> {
  confirmDeleteId.value = "";
  // Сначала сервер: если он отказал, локальную копию не трогаем — иначе диалог
  // останется на сервере и вернётся при следующем открытии списка.
  const result = await removeSession(sessionId);
  if (result.message) {
    error.value = t("chat.deleteServerFailed", { message: result.message });
    return;
  }
  // Вместе с диалогом уходят его авто-записи и набор отказов: история
  // удалена, раскрывать больше нечего.
  try {
    const ids = autoTokenIdsOfSession(tokenEntries.value, sessionId);
    if (ids.length) await removeTokens(ids);
  } catch {
    // Справочник не почистился — записи останутся неиспользованными.
  }
  writeStoredText(window.localStorage, declinedKey(sessionId), "");
  forgetTab(sessionId);
  // Реплики, ждавшие этого диалога, в чужой не переносим.
  queue.value = queue.value.filter((q) => q.sessionId !== sessionId);
}


/** Нижняя граница видимой области: ниже неё список значений прячется под клавиатуру. */
const { keyboardBottom } = useViewport({
  onSync: () => {
    // Клавиатура меняет высоту пачками. Догон низа уже собран в один проход,
    // а scrollToBottom на каждом событии заново читал всю ленту.
    settleToBottom();
    if (fieldPick.value) void placeFieldPick();
    if (chatPick.value) void placeChatPick();
    // Экран повернули / вьюпорт сжался — меню md не должно вылезти за край.
    if (mdMenuOpen.value) clampMdMenu();
    if (quickOpen.value) syncQuickPanelMaxHeight();
  },
});

const chatPickStyle = computed(() => {
  const anchor = chatPickAnchor.value;
  if (!anchor) return undefined;
  return { left: `${anchor.left}px`, top: `${anchor.top}px` };
});

/* ── Проекты ──────────────────────────────────────────────────────────── */

/** Шапка, окно проекта и удаление — в композабле; «Все проекты» открывают шит. */
const {
  headerProjects,
  emptyContext,
  projectModalOpen,
  projectEditing,
  projectCanManageRemote,
  confirmProjectDelete,
  projectDeleteChats,
  projectDeleteServerChats,
  projectDeleteInfo,
  projectDeleteText,
  refreshHeaderProjects,
  openProjectEditById,
  saveProject,
  moveDialogToProject,
  askProjectDelete,
  confirmProjectRemoval,
  backlogConflicts,
  resolveBacklog,
} = useProjects({
  activeSession: () => activeSession.value,
  newSession,
  t,
  servers,
  chatProjectId: () => chatProjectId.value,
  chatServerId: () => chatServerId.value,
  forgetTab,
  dropQueuedForSession: (id) => {
    queue.value = queue.value.filter((item) => item.sessionId !== id);
  },
  notice: showNotice,
});

// Перенос диалога в проект нужен и `useServerSessions` — он создан выше,
// поэтому ссылку заполняем здесь, когда оба композабла уже есть.
moveDialogToProjectRef = moveDialogToProject;

/** Озвучка: включить/выключить авто-проговаривание открытого диалога. */
function toggleAutoSpeak(value: boolean): void {
  setAutoSpeak(value);
}

/** Смена скорости речи из меню тулбара. */
function onRateChange(value: number): void {
  if (Number.isFinite(value)) setSpeechRate(value);
}

watch(
  () => props.projectSettingsRequest,
  async (request) => {
    const id = props.projectSettingsId;
    if (!takeProjectSettingsRequest(request) || !id) return;
    await refreshHeaderProjects();
    openProjectEditById(id);
  },
  { immediate: true },
);

/** Окно «к источнику» для серверного диалога без локальной копии. */
const sourceOpen = ref(false);
const sourceLoading = ref(false);
const sourceError = ref("");
const sourceTitle = ref("");
const sourceTargetId = ref("");
const sourceMessages = ref<SourceMessage[]>([]);

/** Из артефакта — к диалогу-источнику и подсветке сообщения. */
async function openArtifactSource(target: ArtifactSource): Promise<void> {
  projectModalOpen.value = false;
  if (!target.sessionId) return;
  const local = sessions.value.find((item) => item.id === target.sessionId);
  if (local) {
    await openSession(local.id);
    if (target.messageId) await highlightMessage(target.messageId);
    return;
  }
  // Локальной копии нет: у артефакта серверного проекта источник живёт на сервере.
  if (target.serverId) {
    await openRemoteSource(target.serverId, target.sessionId, target.messageId);
    return;
  }
  showNotice(t("artifact.sourceMissing"));
}

/** Найти локальное сообщение поиска и подсветить его, когда лента уже на экране. */
async function focusFoundMessage(): Promise<void> {
  if (!props.focusMessageId && !props.focusRemoteId) return;
  for (let attempt = 0; attempt < SEARCH_FOCUS_RETRY_LIMIT; attempt++) {
    const localId =
      props.focusMessageId ||
      messages.value.find((item) => item.remoteId === props.focusRemoteId)?.id ||
      "";
    if (localId) {
      await highlightMessage(localId);
      const selector = "[data-message-id=" + JSON.stringify(localId) + "]";
      if (document.querySelector(selector)) return;
    }
    await new Promise((resolve) => setTimeout(resolve, SEARCH_FOCUS_RETRY_MS));
  }
}

/** Скролл к сообщению и короткая подсветка — для «к источнику» и поиска. */
async function highlightMessage(messageId: string): Promise<void> {
  await nextTick();
  const selector = "[data-message-id=" + JSON.stringify(messageId) + "]";
  const element = document.querySelector(selector) as HTMLElement | null;
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
  // Подсветка живёт в inline-стилях: элемент принадлежит дочернему компоненту,
  // и scoped-класс из ChatView до него не достанет.
  element.style.transition = "box-shadow 0.4s ease";
  element.style.boxShadow = "0 0 0 2px var(--accent)";
  setTimeout(() => {
    element.style.boxShadow = "";
  }, 2200);
}

/** Диалог с сервера, когда локальной копии нет: только чтение, без отправки. */
async function openRemoteSource(
  serverId: string,
  sessionId: string,
  messageId?: string,
): Promise<void> {
  const server = (await listServers()).find((item) => item.id === serverId);
  if (!server) {
    showNotice(t("artifact.sourceMissing"));
    return;
  }
  sourceTargetId.value = messageId ?? "";
  sourceTitle.value = "";
  sourceMessages.value = [];
  sourceError.value = "";
  sourceLoading.value = true;
  sourceOpen.value = true;
  try {
    const client = await clientFor(server);
    const payload = await client.get(sessionId);
    sourceTitle.value = payload.session.title || t("artifact.remoteTitle");
    sourceMessages.value = sourceMessagesFor(payload.messages);
  } catch (e) {
    sourceError.value = t("artifact.remoteError", { error: describeError(e) });
  } finally {
    sourceLoading.value = false;
  }
}

/** Ответ из ленты — в артефакты проекта: файл остаётся у проекта, не в загрузках. */
async function saveReplyArtifact(message: Message): Promise<void> {
  const session = activeSession.value;
  if (!session) return;
  if (!session.projectId) {
    showNotice(t("chat.saveArtifactNoProject"));
    return;
  }
  try {
    const projects = await listProjects();
    const project = projects.find((item) => item.id === session.projectId);
    if (!project) {
      showNotice(t("chat.saveArtifactNoProject"));
      return;
    }
    await saveMessageAsArtifact(project, session, message);
    showNotice(t("chat.saveArtifactDone"), 4000);
  } catch (error) {
    showNotice(describeError(error));
  }
}


onMounted(() => {
  // Список серверов нужен кнопке «＋ серверная сессия» до открытия окна.
  void loadGenaServers();
  // Окно чата открылось снова — справочник читаем с диска, не из памяти.
  reloadTokens();
  // Скачанный морфологический словарь даёт падежные написания значений.
  void loadMorph();
  // Реплики, ждавшие ответа, поднимаем из IndexedDB — закрытие вкладки их не теряет.
  void restoreQueue();
  // Вернулись на вкладку чата — показываем конец диалога, а не начало.
  void scrollToBottom(true);
  settleToBottom();
  void nextTick(updateJumpHints);
  // Телефон: ввод открывается тапом по чату, а не занимает экран постоянно.
  compactQuery = window.matchMedia("(max-width: 720px)");
  syncCompact(compactQuery.matches);
  compactQuery.addEventListener("change", onCompactChange);
  window.addEventListener("pagehide", flushDraft);
  window.addEventListener("pagehide", restoreLiftOnHide);
  window.addEventListener("pagehide", flushQueue);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onChatFocus);
  // Выделение в поле ввода: плашка «заменить на токен» под полем.
  document.addEventListener("selectionchange", onDocSelectionChange);
  document.addEventListener("pointerdown", onQuickOutside, true);
  // Постоянное хранилище: IndexedDB не должна вычищаться при нехватке места.
  void navigator.storage?.persist?.();
  // Контент вырос (картинки, раскрытые шаги, стрим) — держим низ, если читатель там.
  if (typeof ResizeObserver !== "undefined") {
    threadObserver = new ResizeObserver(() => settleToBottom());
    if (feedEl.value) threadObserver.observe(feedEl.value.$el as Element);
  }
  // Док-оверлей меняет высоту (растёт поле ввода, очередь, подсказки) — держим запас ленты в актуальном виде.
  if (typeof ResizeObserver !== "undefined") {
    dockObserver = new ResizeObserver(() => syncDockSpace());
    if (dockEl.value) dockObserver.observe(dockEl.value);
    panelObserver = new ResizeObserver(() => syncDockSpace());
  }
  syncDockSpace();
  void nextTick(autoGrow);
  composerBoxEl.value = composerPanelRef.value?.boxEl ?? null;
  if (typeof ResizeObserver !== "undefined" && composerBoxEl.value) {
    composerObserver = new ResizeObserver(() => {
      const box = composerBoxEl.value;
      if (!box || composerMeasuring.value) return;
      const boxWidth = box.clientWidth;
      if (boxWidth === composerWidth) return;
      composerWidth = boxWidth;
      composerSideWidths.value = null;
      void autoGrow();
    });
    composerObserver.observe(composerBoxEl.value);
  }
});

function onCompactChange(event: MediaQueryListEvent): void {
  syncCompact(event.matches);
}

onUnmounted(() => {
  publishBusySessions([]);
  clearSilenceTimer();
  disposeTurns();
  compactQuery?.removeEventListener("change", onCompactChange);
  window.removeEventListener("pagehide", flushDraft);
  window.removeEventListener("pagehide", restoreLiftOnHide);
  window.removeEventListener("pagehide", flushQueue);
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("focus", onChatFocus);
  window.clearTimeout(tokenReloadTimer);
  document.removeEventListener("selectionchange", onDocSelectionChange);
  disposeSelectionGesture();
  disposeFeedSelection();
  document.removeEventListener("pointerdown", onQuickOutside, true);
  threadObserver?.disconnect();
  threadObserver = null;
  dockObserver?.disconnect();
  dockObserver = null;
  panelObserver?.disconnect();
  panelObserver = null;
  watchedPanels = [];
  composerObserver?.disconnect();
  composerObserver = null;
  document.documentElement.style.removeProperty("--app-vvh");
  for (const turn of Object.values(turns.value)) turn.controller?.abort();
});

function useStarter(n: number): void {
  draft.value = t(`chat.starters.${n}` as never);
  void autoGrow();
  composerEl.value?.focus();
}

/** Что принимает файловый input: документы + (для Pico) изображения. */
const DOC_ACCEPT = ".pdf,.docx,.xlsx,.txt,.md,.markdown,.csv,.tsv,.json,.log,.yml,.yaml,.epub,.fb2";
const DOC_ACCEPT_IMAGES = `image/*,${DOC_ACCEPT}`;

/** Картинки и документы сообщения — для раздельной отрисовки в истории. */
function imagesOf(message: Message): MessageAttachment[] {
  return (message.attachments ?? []).filter((item) => item.kind === "image" && item.thumb);
}

function filesOf(message: Message): MessageAttachment[] {
  return (message.attachments ?? []).filter((item) => item.kind === "file");
}

/**
 * Состояние композера для будущего `<ChatComposer>`.
 *
 * Пока ChatView владеет всем сама, но отдаёт это дерево подкомпонентам через
 * provider: Ф2 выносит разметку и логику композера без переписывания ref-ов.
 * Ни один член здесь не создаётся заново — все ссылки на существующее
 * состояние, поведение не меняется.
 */
provideChatState({
  // контекст сессии и токенов
  activeSession,
  agentId,
  agents: composerAgents,
  isTokenSession,
  busy,
  // поле и черновик
  composerField,
  composerFieldRef,
  composerPanelRef,
  composerPlaceholder,
  composerDisabled,
  composerLayout,
  composerTall,
  composerCollapsible,
  highlightParts,
  marksScroll,
  marksGutter,
  compact,
  // диктовка, агент, быстрые ответы, контекст
  dictationAvailable,
  dictationListening,
  agentMenuOpen,
  quickReplies,
  quickOpen,
  contextPickerOpen,
  contextChips,
  canSend,
  // выделение и подсказки поля
  fieldPick,
  fieldPickEl,
  fieldPickAnchor,
  fieldSpellings,
  applyFieldPick,
  applyFieldSpelling,
  closeFieldPick,
  otherFieldPick,
  // действия
  guardBlur,
  clearComposer,
  pickImages,
  openContextPicker,
  toggleAgentMenu,
  chooseAgent,
  onComposerCollapse,
  onDictateToggle,
  toggleQuick,
  stop,
  send,
  mentionOpen,
  mentionItems,
  mentionIndex,
  chooseMentionTarget,
  onComposerInput: onComposerInputMention,
  onComposerKey: onComposerKeyMention,
  onComposerPointerDown,
  onComposerSelect,
  onComposerPointerUp,
  onComposerRelease,
  onComposerSelectSoon,
  onPaste,
  onComposerScroll,
  t,
} satisfies ChatComposerState);

</script>

<template>
  <section
    class="chat-panel"
    :class="{ 'is-tokens': isTokenSession(activeSession) }"
    @copy="onChatCopy"
    @pointerdown.capture="onPanelPress"
  >
    <div v-if="isTokenSession(activeSession)" class="chat-panel__watermark" aria-hidden="true">
      <svg v-for="n in 3" :key="n" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="10" width="16" height="10" rx="2.4" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        <circle cx="12" cy="15" r="1.4" />
      </svg>
    </div>
    <p v-if="serverNotice" class="chat-panel__notice" role="status">{{ serverNotice }}</p>
    <p
      v-if="serverSyncError && activeSession && serverSyncError.sessionId === activeSession.id"
      class="chat-panel__notice chat-panel__notice--error"
      role="status"
    >
      {{ t("chat.serverSyncFailed", { error: serverSyncError.message }) }}
    </p>
    <!-- ChatToolbar кладёт сводку, сохранение и озвучку в верхнюю строку
         #topbar-actions. Проект и защита в шапке не выбираются. -->
    <ChatToolbar
      v-if="roomOpen"
      ref="toolbarRef"
      :title="activeSession?.title ?? null"
      :guest-view="activeSession?.continuation === 'view'"
      :can-toggle-guest-mode="canToggleGuestMode"
      :guest-mode-busy="guestModeBusy"
      :token-mode="isTokenSession(activeSession)"
      :view-values="viewValues"
      :md-menu-open="mdMenuOpen"
      :md-saved="mdSaved"
      :md-with-thoughts="mdWithThoughts"
      :speech-available="speechAvailable"
      :speaking-chat="speakingId === 'chat'"
      :auto-speak="autoSpeak"
      :speech-rate="speechRate"
      :can-speak="messages.length > 0 || !!liveStreaming"
      :can-summary="Boolean(activeSession)"
      :summary-fresh="summaryIsFresh(activeSession?.summary, activeSession?.messageCount ?? 0)"
      :show-labels="props.keepComposer && !compact"
      @toggle-guest-mode="toggleGuestMode"
      @open-dictionary="openDictionary"
      @update:view-values="viewValues = $event"
      @update:md-with-thoughts="mdWithThoughts = $event"
      @toggle-md-menu="toggleMdMenu"
      @save-markdown="saveSessionMarkdown"
      @speak-chat="speakChat"
      @toggle-auto-speak="toggleAutoSpeak"
      @rate-change="onRateChange"
      @summary="summarizeActiveDialog"
    />

    <div v-if="limitLabel" class="chat-panel__agentbar">
      <span class="chat-panel__usage">{{ limitLabel }}</span>
    </div>

    <SessionTabs
      :tabs="recentTabs"
      :active-id="activeSessionId"
      :busy-ids="busySessionIds"
      :projects="headerProjects"
      @open="onTabClick"
      @close="closeChatTab"
      @rename="openRename"
    />

    <div class="chat-panel__stage">
      <TokenSheet
        v-if="tokenSheetOpen"
        :show-values="viewValues"
        :session-id="activeSessionId"
        :sessions="recentTabs"
        @close="tokenSheetOpen = false"
        @toggle-values="viewValues = !viewValues"
        @insert="insertTokenName"
        @open-tokens="openTokensTab"
        @created="noteSessionToken"
        @removed="onTokensRemovedFromSheet"
      />
      <ContextPicker
        :open="contextPickerOpen"
        :sessions="sessions"
        :projects="contextProjects"
        :remote-sessions="contextRemote"
        :chips="contextChips"
        :can-manage-projects="projectManageable"
        @close="contextPickerOpen = false"
        @toggle="toggleContextChip"
        @create-project="newContextProject"
        @delete-project="dropContextProject"
      />
      <div
        ref="messagesEl"
        class="chat-panel__messages"
        :style="dockSpace > 0 ? { paddingBottom: `${dockSpace}px` } : null"
        role="log"
        aria-live="polite"
        @scroll="onMessagesScroll"
        @click="onChatTap"
        @pointerup="onFeedSelectSoon"
        @touchend="onFeedSelectSoon"
        @dragover.prevent
        @drop.prevent="onDrop"
      >
        <MessageFeed
          ref="feedEl"
          :rendered-feed="renderedFeed"
          :hidden-count="hiddenCount"
          :last-index="feed.length - 1"
          :total="messages.length"
          :live-key="LIVE_KEY"
          :t="t"
          :role-label="roleLabel"
          :agent-role-label="agentRoleLabel"
          :message-clock="messageClock"
          :message-elapsed="messageElapsed"
          :turn-thoughts="turnThoughts"
          :turn-thought-text="turnThoughtText"
          :thought-expanded="thoughtExpanded"
          :marked-content="markedContent"
          :display-content="displayContent"
          :spoken-content="spokenContent"
          :images-of="imagesOf"
          :files-of="filesOf"
          :md-html="mdHtml"
          :ui-labels="uiLabels"
          :live-streaming="liveStreaming"
          :live-thought-text="liveThoughtText"
          :live-thoughts="liveThoughts"
          :live-clock="activeTurn ? formatClock(activeTurn.startedAt) : ''"
          :live-elapsed="liveElapsed"
          :live-typing="liveTyping"
          :typing-label="typingLabel"
          :composer-disabled="composerDisabled"
          :empty-context="emptyContext"
          :hide-empty-project="props.projectChrome === false"
          :occurrence-message-id="occurrenceMessageId"
          :copied-id="copiedId"
          :speaking-id="speakingId"
          :speech-available="speechAvailable"
          :busy="busy"
          @earlier="showEarlier"
          @starter="useStarter"
          @thought-tap="onThoughtTap"
          @toggle-thought="toggleThought"
          @lift="startEdit"
          @copy="copyText"
          @speak="toggleSpeech"
          @download="downloadReply"
          @artifact="saveReplyArtifact"
          @regenerate="regenerate"
          @open-attachment="openAttachment"
          @save-attachment="downloadAttachment"
          @share-attachment="shareAttachment"
          @markdown-click="onMarkdownClick"
          @message-click="onMessageClick"
          @command-run="sendQuick($event)"
          @image-load="scrollToBottom()"
        />
      </div>

      <div v-if="jumpVisible" class="chat-panel__jump">
        <button
          v-if="canJumpTop"
          type="button"
          class="chat-panel__jump-btn"
          v-tip="t('chat.jumpTop')"
          :aria-label="t('chat.jumpTop')"
          @click="jumpToTop"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 14 6-6 6 6" />
          </svg>
        </button>
        <button
          v-if="canJumpEnd"
          type="button"
          class="chat-panel__jump-btn"
          v-tip="t('chat.jumpEnd')"
          :aria-label="t('chat.jumpEnd')"
          @click="jumpToEnd"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 10 6 6 6-6" />
          </svg>
        </button>
      </div>
    </div>

        <div
          ref="dockEl"
          class="chat-panel__dock"
          :class="{
            'is-overlay': compact && composerOpen,
            'is-float': compact && !composerOpen,
          }"
        >
      <ChatFeedSelection
        v-if="feedPanel && feedSelection"
        :selection="feedSelection"
        :match="feedMatch"
        :already-token="feedAlreadyToken"
        v-model:name="feedName"
        v-model:shared="feedShared"
        :groups="nameSuggestionGroups"
        :has-suggestions="nameSuggestions.length > 0"
        @replace="replaceSelectionInMessage()"
        @apply-dialog-name="applyFeedDialogName()"
        @untokenize="untokenizeSelectionInMessage"
        @create="createTokenFromFeed()"
        @clear="clearFeedSelection"
      />

      <p v-if="!online" class="chat-panel__warning" role="alert">{{ t("chat.offline") }}</p>
      <p v-if="dictationListening" class="chat-panel__recording" role="status" aria-live="polite">
        <span class="chat-panel__recording-dot" aria-hidden="true" />
        {{ t("chat.dictateRecording") }}
      </p>
      <p v-if="dictationMessage" class="chat-panel__warning" role="alert">{{ dictationMessage }}</p>
      <p v-if="attachError" class="chat-panel__warning" role="alert">{{ attachError }}</p>
      <p v-if="fileError" class="chat-panel__warning" role="alert">{{ fileError }}</p>
      <p v-if="errorText" class="chat-panel__warning" role="alert">
        {{ errorText }}
        <button v-if="lastText" type="button" class="chat-panel__link" @click="retry">
          {{ t("chat.retry") }}
        </button>
      </p>
      <!-- Свёрнутый композер: форма не отрисована, плашка остаётся в доке. -->
      <p v-if="notice && !composerOpen" class="chat-panel__notice" role="status">{{ notice }}</p>

      <SessionQueue
        :items="sessionQueue"
        @send-now="sendQueuedNow"
        @edit="editQueued"
        @remove="removeQueued"
      />

      <div
        v-if="!composerOpen"
        class="chat-panel__open-row"
      >
        <span v-if="turnElapsed" class="chat-panel__turn is-dock" role="status">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5V12l3 2" />
          </svg>
          <span>{{ t("chat.turnElapsed", { time: turnElapsed }) }}</span>
        </span>
        <button
          v-if="canStopHere"
          type="button"
          class="chat-panel__open-stop"
          v-tip="t('chat.stop')"
          :aria-label="t('chat.stop')"
          @click="stop"
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="3" />
          </svg>
        </button>
        <button
          type="button"
          class="chat-panel__quick-trigger"
          v-tip="t('chat.composeHint')"
          :aria-label="t('chat.composeHint')"
          @click="openComposer"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
          </svg>
        </button>
        <button
          v-if="dictationAvailable"
          type="button"
          class="chat-panel__quick-trigger"
          :class="{ 'is-listening': dictationListening }"
          v-tip="dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
          :aria-label="dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
          :aria-pressed="dictationListening"
          :disabled="composerDisabled"
          @click="onDictateToggle"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0" />
            <path d="M12 18v3" />
          </svg>
        </button>
        <button
          v-if="quickReplies.length > 0"
          type="button"
          class="chat-panel__quick-trigger"
          data-quick-trigger
          v-tip="t('chat.quickReplies')"
          :aria-label="t('chat.quickReplies')"
          :aria-expanded="quickOpen"
          @click="toggleQuick"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13 2 5 13.5h6L10 22l9-12h-6z" />
          </svg>
        </button>
      </div>

      <div
        v-if="quickOpen && quickReplies.length > 0"
        class="chat-panel__quick"
        role="group"
        tabindex="0"
        :aria-label="t('chat.quickReplies')"
      >
        <button
          v-for="(text, i) in quickReplies"
          :key="i"
          type="button"
          class="chat-panel__quick-item"
          @click="sendQuick(text)"
        >
          {{ text }}
        </button>
        <p v-if="activeAgent" class="chat-panel__quick-agent">{{ activeAgent.name }}</p>
      </div>

      <p
        v-if="turnElapsed && composerOpen"
        class="chat-panel__turn"
        role="status"
      >
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5V12l3 2" />
        </svg>
        <span>{{ t("chat.turnElapsed", { time: turnElapsed }) }}</span>
      </p>

      <div
        v-if="tokenPickVisible"
        class="chat-panel__token-pick"
        role="group"
        :aria-label="t('chat.tokens.insert')"
      >
        <button
          v-for="name in tokenPickNames"
          :key="name"
          type="button"
          class="chat-panel__quick-item"
          @click="insertTokenName(name)"
        >
          ⟦{{ name }}⟧
        </button>
      </div>

      <form
        v-if="composerOpen"
        ref="composerForm"
        class="chat-panel__composer"
        :class="{ 'is-token-mode': isTokenSession(activeSession) }"
        @submit.prevent="send"
        @focusout="onComposerBlur"
      >
        <!-- Уведомление живёт в потоке формы, а не в доке: панель кнопок
             защищённого режима висит абсолютно над формой и иначе его
             накрывает — на красном фоне плашка пропадала. -->
        <p v-if="notice" class="chat-panel__notice" role="status">{{ notice }}</p>
        <p v-if="lifted" class="chat-panel__lift" role="status">
          <span>{{ t("chat.lifted") }}</span>
          <button type="button" class="chat-panel__link" @click="cancelLift">
            {{ t("chat.cancel") }}
          </button>
        </p>
        <PrivacyComposerChrome
          v-if="tokenSessionNow"
          :panel-active="!!activeHit || panelTokenized"
          :panel-value="
            panelTokenized
              ? panelValue
              : panelValue || activeHit?.value || ''
          "
          :panel-name="panelName"
          :row1="privacyChips.row1"
          :row2="privacyChips.row2"
          :hints="privacyNameHints"
          :ignored="activeHit?.status === 'ignored'"
          :tokenized="panelTokenized"
          :match-count="activeMatchCount"
          :open-hit-count="openHitCount"
          :active-open-index="activeOpenIndex"
          :pick-open="tokenPickOpen"
          :view-values="viewValues"
          @update:panel-name="panelName = $event"
          @confirm="(n, scope) => void confirmActive(n, scope)"
          @ignore="() => void ignoreActive()"
          @restore="() => void restoreActive()"
          @untokenize="() => untokenizeActive()"
          @close="selectHit(null)"
          @prev="goPrev"
          @next="goNext"
          @dictionary="openDictionary"
          @toggle-pick="toggleTokenPick"
          @toggle-values="viewValues = !viewValues"
          @exit="leaveTokenMode"
        />
        <AttachmentTray
          :images="pendingImages"
          :docs="pendingDocs"
          @remove-image="removeImage"
          @remove-document="removeDocument"
        />
        <ContextTray
          :chips="contextChips"
          :states="contextStates"
          @remove="removeContextChip"
        />
        <input
          ref="fileInput"
          class="chat-panel__file"
          type="file"
          :accept="supportsImages ? DOC_ACCEPT_IMAGES : DOC_ACCEPT"
          multiple
          @change="onFilesPicked"
        />
          <ChatComposer />
        <div v-if="pendingTokenSend" class="chat-panel__token-confirm" role="alert">
          <p class="chat-panel__token-confirm-text">
            {{ offerSpans.length > 0 ? t("chat.tokens.confirmSendOpen") : t("chat.tokens.confirmSend") }}
          </p>
          <div class="chat-panel__token-confirm-actions">
            <button type="button" class="chat-panel__token-btn" @click="cancelTokenSend">
              {{ t("chat.cancel") }}
            </button>
            <button
              type="button"
              class="chat-panel__token-btn is-primary"
              @click="confirmTokenSend"
            >
              {{ t("chat.tokens.confirmSendAction") }}
            </button>
          </div>
        </div>

        <div v-if="pendingReplaceAll" class="chat-panel__token-confirm" role="alert">
          <p class="chat-panel__token-confirm-text">
            {{ t("chat.tokens.replaceAllConfirm", { count: pendingReplaceAllCount }) }}
          </p>
          <div class="chat-panel__token-confirm-actions">
            <button type="button" class="chat-panel__token-btn" @click="cancelReplaceAll">
              {{ t("chat.cancel") }}
            </button>
            <button
              type="button"
              class="chat-panel__token-btn is-primary"
              @click="replaceAllOccurrences"
            >
              {{ t("chat.tokens.replaceAll", { count: pendingReplaceAllCount }) }}
            </button>
          </div>
        </div>

        <ChatSelectionBanner
          v-if="selectionBanner"
          ref="selectionBannerEl"
          :fragment="bannerFragment"
          :token="bannerToken"
          :scope="bannerScope"
          :has-match="!!selectionMatch || !!occurrenceToken"
          :already-token="selectionAlreadyToken"
          :occurrence-total="occurrenceTotal"
          :occurrence-index="occurrenceIndex"
          :token-session="tokenSessionNow"
          v-model:name="selectionName"
          v-model:case-sensitive="selectionCaseSensitive"
          v-model:shared="selectionShared"
          :groups="nameSuggestionGroups"
          :has-suggestions="nameSuggestions.length > 0"
          :blocked-hint="occurrenceBlockedHint"
          @step="stepOccurrence($event)"
          @replace="onReplaceClick"
          @replace-all="askReplaceAll"
          @apply-dialog-name="applySelectionDialogName()"
          @create="createTokenFromSelection()"
          @dismiss="dismissSelection"
        />
      </form>
      <div v-if="stickBottom && composerOpen" class="chat-panel__footer">
        <AppFooter @about="emit('open-about')" />
      </div>
    </div>

    <div
      v-if="chatPick"
      ref="chatPickBox"
      class="chat-panel__pick is-chat"
      :class="{ 'is-placed': chatPickAnchor, 'is-below': chatPickAnchor?.below }"
      :style="chatPickStyle"
      role="group"
      :aria-label="t('chat.tokens.selection')"
    >
      <div class="chat-panel__pick-col">
        <div class="chat-panel__pick-head">
          <button
            v-if="!chatPick.tokenized"
            type="button"
            class="chat-panel__pick-bubble is-token"
            @click="guardBlur(); applyChatToken()"
          >
            ⟦{{ chatPick.name }}⟧
          </button>
          <span v-else class="chat-panel__pick-bubble is-token">⟦{{ chatPick.name }}⟧</span>
          <button
            v-if="chatPick.tokenized"
            type="button"
            class="chat-panel__pick-close"
            v-tip="t('chat.tokens.untokenize')"
            :aria-label="t('chat.tokens.untokenize')"
            @click="guardBlur(); dismissChatPick()"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <span v-if="chatPick.tokenized && chatSpellings.length > 0" class="chat-panel__pick-list">
          <button
            v-for="spelling in chatSpellings"
            :key="spelling"
            type="button"
            class="chat-panel__pick-bubble"
            @click="guardBlur(); applyChatSpelling(spelling)"
          >
            {{ spelling }}
          </button>
        </span>
      </div>
    </div>

    <div
      v-if="lightbox"
      class="chat-panel__lightbox"
      role="dialog"
      aria-modal="true"
      @click="lightbox = ''"
    >
      <img :src="lightbox" alt="" />
    </div>

    <DocumentViewer
      :open="Boolean(docViewer)"
      :name="docViewer?.attachment.name ?? ''"
      :html="docViewerHtml"
      :source="docViewer?.text ?? ''"
      :loading="docViewerLoading"
      :error="docViewerError"
      :labels="docViewerLabels"
      @close="closeDocViewer"
      @download="downloadDocViewer"
      @share="shareDocViewer"
    />

    <SessionNameModal
      :open="renameTarget !== null"
      :name="renameTarget?.title ?? ''"
      :title="t('chat.editTitle')"
      :placeholder="t('chat.renamePlaceholder')"
      :rename-label="t('chat.rename')"
      :close-label="t('chat.close')"
      @rename="applyRename"
      @close="renameTarget = null"
    />

    <TextModal
      :open="Boolean(titleShown)"
      :title="t('chat.sessionName')"
      :text="titleShown"
      :close-label="t('chat.close')"
      @close="titleShown = ''"
    />

    <TextModal
      :open="tokenLockOpen"
      :title="t('chat.tokenModeLockedTitle')"
      :text="tokenLockText"
      :close-label="t('chat.close')"
      @close="tokenLockOpen = false"
    />

    <ConfirmModal
      :open="selectionConfirm !== null"
      :title="t('chat.tokens.replaceTitle')"
      :message="t('chat.tokens.replaceQuestion', { name: selectionConfirm?.name ?? '' })"
      :confirm-label="t('chat.tokens.replaceSelection')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmSelectionReplace"
      @cancel="selectionConfirm = null"
    />

    <ConfirmModal
      :open="chunkConfirm !== null"
      :title="t('chat.chunkConfirm.title')"
      :message="chunkConfirmMessage"
      :confirm-label="t('chat.chunkConfirm.send')"
      :cancel-label="t('chat.cancel')"
      :danger="false"
      @confirm="onChunkConfirm"
      @cancel="onChunkCancel"
    />

    <ProjectModal
      :open="projectModalOpen"
      :project="projectEditing"
      :servers="servers.map((server) => ({ id: server.id, name: server.name || server.url }))"
      :can-manage-remote="projectCanManageRemote"
      :summary-fresh="
        summaryIsFresh(
          projectEditing?.summary,
          sessions
            .filter((item) => item.projectId === projectEditing?.id)
            .reduce((sum, item) => sum + (item.messageCount ?? 0), 0),
        )
      "
      :summary-busy="summaryModalBusy && summaryModalTitle === t('project.summary')"
      :backlog-conflict="projectEditing ? backlogConflicts[projectEditing.id] ?? null : null"
      @save="saveProject"
      @backlog-resolve="resolveBacklog"
      @cancel="projectModalOpen = false"
      @remove="askProjectDelete"
      @open-source="openArtifactSource"
      @summarize="summarizeActiveProject"
    />

    <SummaryModal
      :open="summaryModalOpen"
      :title="summaryModalTitle"
      :text="summaryModalText"
      :busy="summaryModalBusy"
      :busy-label="t('chat.ctx.summarizing')"
      @close="summaryModalOpen = false"
    />

    <SourceSessionView
      :open="sourceOpen"
      :title="sourceTitle"
      :hint="t('artifact.remoteHint')"
      :messages="sourceMessages"
      :target-id="sourceTargetId"
      :loading="sourceLoading"
      :error="sourceError"
      :loading-label="t('artifact.remoteLoading')"
      :empty-label="t('artifact.remoteEmpty')"
      :close-label="t('artifact.close')"
      @close="sourceOpen = false"
    />

    <ConfirmModal
      :open="Boolean(confirmProjectDelete)"
      :title="t('project.delete')"
      :message="projectDeleteText"
      :confirm-label="t('project.delete')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmProjectRemoval"
      @cancel="confirmProjectDelete = null"
    >
      <template #options>
        <label v-if="projectDeleteInfo.count > 0">
          <input v-model="projectDeleteChats" type="checkbox" />
          {{ t('project.deleteWithChats') }}
        </label>
        <label v-if="projectDeleteChats && projectDeleteInfo.server">
          <input v-model="projectDeleteServerChats" type="checkbox" />
          {{ t('project.deleteWithChatsServer') }}
        </label>
      </template>
    </ConfirmModal>

    <ConfirmModal
      :open="Boolean(confirmDeleteSession)"
      :title="t('chat.deleteDialog')"
      :message="deleteConfirmText"
      :confirm-label="t('chat.confirm')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmDeleteSession && removeDialog(confirmDeleteSession.id)"
      @cancel="confirmDeleteId = ''"
    />

    <ConfirmModal
      :open="Boolean(confirmRegenerateMessage)"
      :title="t('chat.regenerate')"
      :message="t('chat.regenerateConfirm')"
      :confirm-label="t('chat.regenerate')"
      :cancel-label="t('chat.cancel')"
      @confirm="
        confirmRegenerateMessage && runRegenerate(confirmRegenerateMessage);
        confirmRegenerateId = ''
      "
      @cancel="confirmRegenerateId = ''"
    />

    <SendPrivacyConfirm
      :open="privacySendOpen"
      :count="openHitCount"
      :step="privacySendStep"
      @cancel="cancelPrivacySend"
      @send-plain="() => void onPrivacySendPlain()"
      @confirm-plain="() => void onPrivacyConfirmPlain()"
    />

    <ServerSheet
      :open="serverDialog"
      :servers="servers"
      :choice="serverChoice"
      :busy="serverDialogBusy"
      :error="serverDialogError"
      :sessions="serverSessions"
      @close="serverDialog = false"
      @choice-change="onServerChoice"
      @new-session="newServerSession"
      @open-session="openRemoteSession"
    />

    <SessionTagsDialog
      :open="tagsTarget !== null"
      :session-title="tagsTarget?.title ?? ''"
      :tags="tagsTarget?.tags ?? []"
      :suggestions="allTags"
      @close="tagsTarget = null"
      @save="saveTags"
    />
  </section>
</template>

<!-- стили разнесены по файлам 30.11.2026: shell / tokens / dock-modes (scoped),
     controls / markdown / server-sheet (глобальные). Порядок блоков сохраняет каскад. -->
<style scoped src="../ui/styles/chat/shell.css"></style>
<style src="../ui/styles/chat/tokens.css"></style>
<style scoped src="../ui/styles/chat/pick.css"></style>
<style scoped src="../ui/styles/chat/dock-modes.css"></style>
<style src="../ui/styles/chat/controls.css"></style>
<style src="../ui/styles/chat/markdown.css"></style>
<style src="../ui/styles/chat/server-sheet.css"></style>
