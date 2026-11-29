<script setup lang="ts">
/**
 * Чат Gena. Разметка и стили — порт `AiChatPanel` из code2graph
 * (toolbar → stage с пузырями → dock с композером), данные и транспорт — Gena.
 * Голос: диктовка (Web Speech) и озвучка ответов (Speech Synthesis).
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from "vue";
import {
  activeProjectId,
  activeSessionId,
  agents,
  appendMessage,
  assignSessionAgent,
  stampUnownedReplies,
  clearMessages,
  createSession,
  deleteMessagesFrom,
  duplicateSession,
  editMessage,
  getAgentKey,
  loadMessages,
  loadSessions,
  messages,
  pinSession,
  setActiveProject,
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
  ackTokenSend,
} from "@/lib/store";
import { newId } from "@/lib/id";
import { shouldOpenLastSession } from "@/lib/session-open";
import { collectTags } from "@/lib/session-tags";
import { composerFieldHeight, isSendKey } from "@/lib/composer";
import { clampShiftX } from "@/lib/popover-clamp";
import {
  COMPOSER_LAYOUTS,
  COMPOSER_SIDE_GAPS,
  composerButtonsSignature,
  layoutForLines,
  resolveComposerLayout,
  type ComposerLayout,
} from "@/lib/composerLayout";
import { measureCaret, placeBubble } from "@/domain/token/caret-point";
import { describeFieldPick, replaceFieldPick, tokenAtCaret, type FieldPick } from "@/lib/tokens/field-pick";
import AppFooter from "@/components/AppFooter.vue";
import TokenSheet from "@/components/TokenSheet.vue";
import SessionTabs from "@/components/SessionTabs.vue";
import HistorySheet from "@/components/HistorySheet.vue";
import ProjectSwitcher from "@/components/ProjectSwitcher.vue";

import SessionTagsDialog from "@/components/SessionTagsDialog.vue";
import SessionQueue from "@/components/SessionQueue.vue";
import MessageBubble from "@/components/MessageBubble.vue";
import AttachmentTray from "@/components/AttachmentTray.vue";
import ContextTray from "@/components/ContextTray.vue";
import ContextPicker from "@/components/ContextPicker.vue";
import { makeChip, type ContextChip } from "@/lib/context-bridge";
import { resolveContext, withContext } from "@/lib/context-resolve";
import {
  addSessionToProject,
  countByProject,
  createProject,
  migrateProjectLinks,
  removeSessionFromProject,
  updateProject,
  removeProject,
  saveSessionSummary,
} from "@/lib/projects";
import { summarizeSession } from "@/lib/summary";
import { clientFor } from "@/lib/gena-server";
import { projectScope } from "@/lib/project-scope";
import { listenToAgent, sendToAgent, type TransportAttachment } from "@/lib/agent-client";
import { cancelAgentTurn } from "@/lib/agent-client";
import { describeError } from "@/lib/errors";
import { markdownLabels, mdHtml } from "@/lib/chat-markdown";
import type { Project } from "@/storage/types";
import { viewerHtml, viewerKindOf, type ViewerKind, type ViewerLabels } from "@/lib/text-viewer";
import { toCsv, toTsv, xlsxBlob } from "@/lib/table-file";
import { hasOpenSlot } from "@/lib/model-fallback";
import { canCall, getCallCount, recordCall } from "@/storage/usage";
import { listMessages, listProjects, listServers, listSessions, putSession } from "@/storage/db";
import {
  createServerSession,
  listServerSessions,
  openServerSession,
  serverSyncError,
  setSessionContinuation,
} from "@/lib/server-sessions";
import { downloadText, markdownFileName, sessionToMarkdown } from "@/lib/session-export";
import type { ServerSession } from "@/lib/gena-server";
import { useLocale } from "@/i18n";
import {
  dictationAvailable,
  dictationError,
  dictationListening,
  stopDictation,
  toggleDictation,
} from "@/lib/dictation";
import {
  autoSpeak,
  SPEECH_RATES,
  setAutoSpeak,
  setSpeechRate,
  speak,
  speakParts,
  speakingId,
  stopSpeaking,
  speechAvailable,
  speechRate,
  toggleSpeech,
} from "@/lib/speech";
import {
  DocumentError,
  documentKindOf,
  documentsToMessage,
  prepareDocument,
  type PreparedDocument,
} from "@/lib/documents";
import type { Agent, GenaServer, Message, MessageAttachment, Session } from "@/storage/types";
import { ImageError, prepareImage, type PreparedImage } from "@/lib/images";
import {
  attachmentFromBlobUrl,
  downloadMediaFile,
  fetchMediaBlob,
  fetchMediaText,
  fileAttachmentFromIncoming,
  getCachedMedia,
  shareMediaFile,
} from "@/lib/media";
import {
  collectTrailingThoughts,
  collectTurnThoughts,
  thoughtText,
  withoutToolCalls,
} from "@/lib/turns";
import {
  hasAnswerSince,
  isPendingFresh,
  shouldResume,
  type PendingTurn,
} from "@/lib/resume";
import { readQueued, toPersisted, type RestoredQueue } from "@/lib/queue";
import { listQueued, replaceQueued } from "@/storage/queue";
import { answerElapsed, formatClock, formatDuration } from "@/lib/time";
import { capabilitiesOf } from "@/infrastructure/transports";
import { isBusySession as isSessionBusy, liveSessionCount, pickRunnable } from "@/lib/turn-queue";
import { useSessionTabs } from "@/composables/useSessionTabs";
import { tabAfterClose } from "@/domain/turn/tabs";
import { useLiveTurns } from "@/composables/useLiveTurns";
import {
  AGENT_STORAGE_KEY,
  FEED_WINDOW,
  MAX_PENDING,
  PENDING_KEY,
  declinedKey,
  draftKey,
  forgetPending,
  parsePending,
  pendingFor,
  readStoredText,
  rememberPending,
  writeStoredText,
} from "@/domain/turn/draft";
import { idleTurn, stepTurn } from "@/domain/turn/machine";
import {
  entriesForSession,
  loadTokens,
  removeTokens,
  replaceValues,
  saveToken,
  saveTokens,
  tokenEntries,
  tokenEntryByName,
  tokenInSession,
  tokensLoaded,
  TokenError,
  type TokenEntry,
} from "@/lib/tokens/registry";
import { formatToken, isValidTokenName, parseTokens, tokenNameKey } from "@/domain/token/format";
import { aliasByName, upsertAlias } from "@/domain/token/dialog-alias";
import { findSelectionEntry, replaceRange } from "@/domain/token/selection";
import { loadNameBases, suggestBaseNames } from "@/domain/token/name-bases";
import { replaceSelectionWithToken, replaceTokenWithValue } from "@/lib/tokens/message-replace";
import {
  applyForms,
  assignForms,
  formAt,
  formLookup,
  formsOf,
  lookupForm,
  keepForms,
  keptForms,
  preferForms,
  rememberForm,
  shiftForms,
  tokenIndexAt,
  type FormStore,
} from "@/lib/tokens/forms";
import {
  findOccurrences,
  replaceAllInText,
  replaceSpan,
  stepIndex,
} from "@/lib/tokens/occurrences";
import {
  draftOffsetForVisible,
  draftText,
  toDraftCaret,
  visibleOffsetForDraft,
  visibleText,
} from "@/lib/tokens/display";
import { contextForms, restoreValuesWithCase } from "@/lib/tokens/context-case";
import { tokenModeActive } from "@/lib/tokens/mode-intent";
import { agentRequiresTokens, tokenModeLockReason } from "@/lib/tokens/agent-lock";
import { highlightSegments, markChatHtml, type MarkSpan } from "@/lib/tokens/highlight";
import { findOfferSpans } from "@/domain/token/substitute";
import { withDeclensions } from "@/lib/tokens/morph/service";
import { loadMorph } from "@/lib/tokens/morph/service";
import { forAgent, historyForAgent, tokensReady } from "@/lib/tokens/outgoing";
import { insertTokenAt } from "@/domain/token/insert";
import {
  applyTokenPick,
  filterTokenNames,
  findTokenTrigger,
  type TokenTrigger,
} from "@/domain/token/trigger";
import ConfirmModal from "@/components/ConfirmModal.vue";
/** Модалка проекта грузится по первому открытию: в основном бандле ей нечего делать. */
const ProjectModal = defineAsyncComponent(() => import("@/components/ProjectModal.vue"));
import DocumentViewer from "@/components/DocumentViewer.vue";
import SessionNameModal from "@/components/SessionNameModal.vue";
import TextModal from "@/components/TextModal.vue";
import PrivacyCheckPanel from "@/components/PrivacyCheckPanel.vue";
import type { Finding, FindingType } from "@/domain/privacy/detect";
import { isPrivacyModelReady, privacyModel } from "@/lib/privacy/model-settings";
import { scanPrivacy } from "@/lib/privacy/scan";
import { planAutoTokens } from "@/domain/privacy/autotoken";
import { restoreTokenValue, tokenUsedInHistory } from "@/domain/privacy/panel";
import { keepDeclinedAway, readDeclinedSet, valueHash, writeDeclinedSet } from "@/domain/privacy/declined";
import { autoTokenIdsOfSession, gcAutoTokens } from "@/domain/privacy/gc";
import { agentId } from "@/lib/active-agent";
import { reportAgentUse } from "@/analytics/usage";

const { t, locale } = useLocale();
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

// --- M3: проверка перед отправкой ---
// Панель не запрещает отправку, а предлагает: найденные значения заменяются
// на `[сумма]`, `[карта]` и т.п. Работает только в защищённом режиме
// (решение Сергея 26.11.2026): в обычном чате подсказка не появляется,
// текст уходит как есть.
const privacyFindings = ref<Finding[]>([]);
/** Включённые чипы типов с панели: null — панель не открывалась, закрываем всё. */
const privacySendTypes = ref<Set<FindingType> | null>(null);
/** Текст, на котором эти находки найдены: позиции подсветки верны только для него. */
const privacyFindText = ref("");
const privacyMasked = ref(0);
const privacyUndoText = ref<string | null>(null);
/** Записи, созданные последним автоскрытием: откат снимает их одним пакетом. */
const privacyAutoIds = ref<string[]>([]);
const privacyDismissed = ref<string | null>(null);
/** Панель открыта, пока не нажали ×: «Скрыть» и «Вернуть текст» её не сворачивают. */
const privacyPanelOpen = ref(false);
let privacyTimer: ReturnType<typeof setTimeout> | null = null;
let privacyMasking = false;

/** Модель поиска ПД настроена в «Подключениях» — щит выглядит иначе. */
const privacyModelOn = computed(() => isPrivacyModelReady(privacyModel.value));
/** Модель настроена, но скан шёл локально: последняя попытка не удалась. */
const privacyModelDown = ref(false);
const privacyShieldHint = computed(() => {
  if (!privacyModelOn.value) return t("chat.tokenMode");
  return privacyModelDown.value ? t("chat.privacy.modelFallback") : t("chat.privacy.modelOn");
});

/** Номер скана: ответ модели от устаревшего текста не должен перебивать свежий. */
let privacyScanSeq = 0;

function schedulePrivacyCheck(text: string): void {
  if (privacyTimer) clearTimeout(privacyTimer);
  privacyTimer = setTimeout(() => {
    privacyTimer = null;
    if (
      !text.trim() ||
      !isTokenSession(activeSession.value) ||
      privacyDismissed.value === text
    ) {
      privacyFindings.value = [];
      privacyFindText.value = "";
      return;
    }
    const seq = ++privacyScanSeq;
    void scanPrivacy(text, { model: privacyModelOn.value }).then(async (outcome) => {
      // Отказы помним по диалогу: хеши, не значения.
      const declined = readDeclinedSet(
        window.localStorage,
        declinedKey(activeSessionId.value),
      );
      const findings = await keepDeclinedAway(outcome.findings, declined);
      // Текст успел измениться — результат устарел.
      if (seq !== privacyScanSeq) return;
      privacyFindings.value = findings;
      privacyFindText.value = text;
      // Нашли что скрыть — панель открывается и дальше держится сама.
      if (findings.length) privacyPanelOpen.value = true;
      privacyModelDown.value = outcome.modelError === "network" || outcome.modelError === "bad_response";
    });
  }, 250);
}

watch(draft, (value) => {
  // Наше собственное маскирование не должно стирать «Скрыто: N».
  if (privacyMasking) {
    schedulePrivacyCheck(value);
    return;
  }
  privacyMasked.value = 0;
  privacyUndoText.value = null;
  privacyAutoIds.value = [];
  schedulePrivacyCheck(value);
});

// Переключили защищённый режим — панель либо появляется сразу, либо исчезает.
watch(
  () => isTokenSession(activeSession.value),
  (on) => {
    resetPrivacyCheck();
    if (on) schedulePrivacyCheck(draft.value);
  },
);

function resetPrivacyCheck(): void {
  if (privacyTimer) {
    clearTimeout(privacyTimer);
    privacyTimer = null;
  }
  // Ответ скана, запущенного до сброса, больше не нужен.
  privacyScanSeq += 1;
  privacyFindings.value = [];
  privacyFindText.value = "";
  privacyMasked.value = 0;
  privacyUndoText.value = null;
  privacyAutoIds.value = [];
  privacyDismissed.value = null;
  privacyPanelOpen.value = false;
}

/**
 * Скрыть найденное: находки становятся настоящими токенами справочника.
 *
 * Раньше здесь вставлялся `[сумма]` — просто текст, и значение терялось.
 * Теперь значение сохраняется записью `source: "auto"`, поэтому «показать
 * значения», подсветка и «вернуть текст» работают общим кодом справочника.
 */
async function onPrivacyMask(types: FindingType[]): Promise<void> {
  await applyPrivacyMask(privacyFindings.value, new Set(types));
}

/** Скрыть одну находку из списка панели. */
async function onPrivacyHide(finding: Finding): Promise<void> {
  await applyPrivacyMask([finding], new Set([finding.type]));
}

/**
 * «Не скрывать»: значение больше не предлагаем в этом диалоге.
 * В хранилище уходит только хеш — текст отказа не сохраняется.
 */
async function onPrivacyDecline(finding: Finding): Promise<void> {
  privacyFindings.value = privacyFindings.value.filter((item) => item !== finding);
  const hash = await valueHash(finding.value);
  if (!hash) return;
  const key = declinedKey(activeSessionId.value);
  const declined = readDeclinedSet(window.localStorage, key);
  if (declined.has(hash)) return;
  declined.add(hash);
  writeDeclinedSet(window.localStorage, key, declined);
}

/**
 * Записи, созданные детектором в этом диалоге: панель показывает их
 * с «Вернуть текст», поэтому значение остаётся в памяти справочника.
 */
const privacyAutoTokens = computed(() =>
  entriesForSession(activeSessionId.value ?? null).filter((entry) => entry.source === "auto"),
);

/**
 * Панель открыта, пока не нажали «×», и в ней есть что показать: находки,
 * итог последнего скрытия или авто-токены с «Вернуть текст». Действия внутри
 * панели её не закрывают — иначе после первого «Скрыть» пропадали бы
 * остальные варианты.
 */
const privacyPanelVisible = computed(
  () =>
    isTokenSession(activeSession.value) &&
    privacyPanelOpen.value &&
    (privacyFindings.value.length > 0 ||
      privacyMasked.value > 0 ||
      privacyAutoTokens.value.length > 0),
);

/**
 * Вернуть значение авто-токена в черновик. Запись удаляется только если
 * токена нет в отправленной истории — иначе прошлые сообщения перестанут
 * раскрываться.
 */
async function onPrivacyReturnToken(id: string): Promise<void> {
  const entry = tokenEntries.value.find((item) => item.id === id);
  if (!entry) return;
  privacyPanelOpen.value = true;
  const result = restoreTokenValue(draft.value, entry.name, entry.value);
  if (result.hits) {
    privacyMasking = true;
    draft.value = result.text;
    // Если в черновике больше нет авто-токенов, статус «Скрыто: N» больше не врёт.
    const autoNames = new Set(privacyAutoTokens.value.map((item) => tokenNameKey(item.name)));
    const stillHidden = parseTokens(draft.value).some((token) => autoNames.has(tokenNameKey(token.name)));
    if (!stillHidden) privacyMasked.value = 0;
    void nextTick(() => {
      privacyMasking = false;
      void autoGrow();
      schedulePrivacyCheck(draft.value);
    });
  }
  const history = messages.value.map((message) => message.content ?? "").join("\n");
  if (tokenUsedInHistory(history, entry.name)) return;
  try {
    await removeTokens([entry.id]);
    pendingSessionTokenIds.value = pendingSessionTokenIds.value.filter((item) => item !== entry.id);
  } catch {
    // Справочник не почистился — запись останется неиспользованной.
  }
}

/**
 * Закрыть перед отправкой всё, что видит локальный детектор (M7).
 *
 * Скан идёт по самому тексту, а не по прошлым находкам: пока человек собирал
 * реплику, он мог вставить новое. Модель здесь не зовём — отправка не должна
 * ждать сеть. Не удалось записать справочник — отправку отменяем: открытый
 * текст агенту не уходит.
 */
async function fixOutgoing(
  text: string,
  session: Session | null,
  types: ReadonlySet<FindingType> | null,
): Promise<{ text: string; ok: boolean }> {
  if (!text.trim()) return { text, ok: true };
  const outcome = await scanPrivacy(text, { model: false });
  if (!outcome.findings.length) return { text, ok: true };
  const declined = readDeclinedSet(
    window.localStorage,
    declinedKey(session?.id ?? activeSessionId.value),
  );
  const allowed = await keepDeclinedAway(outcome.findings, declined);
  if (!allowed.length) return { text, ok: true };
  const plan = planAutoTokens(
    text,
    allowed,
    types,
    entriesForSession(session?.id ?? null),
    tokenEntries.value.map((entry) => entry.name),
  );
  if (!plan.hidden) return { text, ok: true };
  if (plan.create.length) {
    try {
      const created = await saveTokens(
        plan.create.map((item) => ({
          name: item.name,
          value: item.value,
          type: item.type,
          source: "auto" as const,
          ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
          ...scopeForNewToken(false),
        })),
      );
      for (const entry of created) noteSessionToken(entry);
    } catch (failure) {
      error.value = failure instanceof TokenError
        ? describeTokenError(failure.code)
        : t("tokens.error.save_failed");
      return { text, ok: false };
    }
  }
  return { text: plan.text, ok: true };
}

/**
 * Убрать авто-записи диалога, которых больше нет ни в истории, ни в черновике
 * (M6). История читается из базы целиком: окно ленты обрезано, и по нему
 * старый токен выглядел бы сиротой, а его сообщения перестали бы раскрываться.
 */
async function collectAutoTokens(sessionId: string): Promise<void> {
  try {
    const history = await listMessages(sessionId);
    const draftText = readStoredText(window.localStorage, draftKey(sessionId));
    const ids = gcAutoTokens(tokenEntries.value, sessionId, [
      ...history.map((message) => message.content ?? ""),
      draftText,
    ]);
    if (ids.length) await removeTokens(ids);
  } catch {
    // Уборка не критична: следующая отправка попробует снова.
  }
}

/** Общая часть «скрыть»: панель целиком или одна находка. */
async function applyPrivacyMask(
  findings: readonly Finding[],
  types: ReadonlySet<FindingType>,
): Promise<void> {
  const sessionId = activeSessionId.value ?? null;
  const plan = planAutoTokens(
    draft.value,
    findings,
    types,
    entriesForSession(sessionId),
    tokenEntries.value.map((entry) => entry.name),
  );
  if (!plan.hidden) return;
  privacyPanelOpen.value = true;

  const before = draft.value;
  let created: TokenEntry[] = [];
  if (plan.create.length) {
    try {
      created = await saveTokens(
        plan.create.map((item) => ({
          name: item.name,
          value: item.value,
          type: item.type,
          source: "auto" as const,
          ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
          ...scopeForNewToken(false),
        })),
      );
    } catch (failure) {
      // Справочник не записался — текст не трогаем, иначе значение пропадёт.
      error.value = failure instanceof TokenError
        ? describeTokenError(failure.code)
        : t("tokens.error.save_failed");
      return;
    }
    for (const entry of created) noteSessionToken(entry);
    // Новый диалог: сами токены уже записаны, дописываем бандл к пачке
    // прошлых — noteSessionToken это и делает.
  }

  privacyUndoText.value = before;
  privacyAutoIds.value = created.map((entry) => entry.id);
  privacyMasking = true;
  draft.value = plan.text;
  // Позиции после замены сдвинулись, поэтому старый список не годится — но и
  // закрывать панель нельзя: человек скрыл одно, а остальные находки должны
  // остаться на месте. Чистим и сразу пересканируем новый текст.
  privacyFindings.value = [];
  privacyMasked.value = plan.hidden;
  void nextTick(() => {
    privacyMasking = false;
    void autoGrow();
    schedulePrivacyCheck(plan.text);
  });
}

async function onPrivacyUndo(): Promise<void> {
  const previous = privacyUndoText.value;
  if (previous === null) return;
  privacyPanelOpen.value = true;
  const created = privacyAutoIds.value;
  privacyAutoIds.value = [];
  privacyMasking = true;
  draft.value = previous;
  privacyUndoText.value = null;
  privacyMasked.value = 0;
  void nextTick(() => {
    privacyMasking = false;
    void autoGrow();
    schedulePrivacyCheck(previous);
  });
  if (!created.length) return;
  // Что уже ушло в историю, не удаляем: иначе отправленное сообщение
  // перестанет раскрываться. В черновике этих токенов после отката нет.
  const history = messages.value
    .map((message) => message.content ?? "")
    .join("\n");
  const orphans = created.filter((id) => {
    const entry = tokenEntries.value.find((item) => item.id === id);
    return entry ? !history.includes(formatToken(entry.name)) : false;
  });
  if (!orphans.length) return;
  try {
    await removeTokens(orphans);
    const pending = new Set(orphans);
    pendingSessionTokenIds.value = pendingSessionTokenIds.value.filter((id) => !pending.has(id));
  } catch {
    // Справочник не почистился — токены просто останутся неиспользованными.
  }
}

function onPrivacyTypes(types: FindingType[] | null): void {
  privacySendTypes.value = types ? new Set(types) : null;
}

function onPrivacyDismiss(): void {
  privacyDismissed.value = draft.value;
  if (privacyTimer) {
    clearTimeout(privacyTimer);
    privacyTimer = null;
  }
  // Скан, запущенный до «×», не должен открыть панель заново.
  privacyScanSeq += 1;
  privacyFindings.value = [];
  privacyFindText.value = "";
  privacyMasked.value = 0;
  privacyUndoText.value = null;
  privacyAutoIds.value = [];
  privacyPanelOpen.value = false;
}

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
  return replaceValues(text, undefined, entriesForSession(session?.id ?? null)).text;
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

/**
 * Написания, которые человек выбрал для вхождения в сообщении.
 * Ключ — id сообщения, внутри «имя#номер» → строка.
 */
const messageForms = ref<Record<string, Record<string, string>>>({});

/** Лента с подсветкой: красным — токен, жёлтым — значение, которое можно заменить. */
function markedContent(text: string, messageId: string): string {
  if (!isTokenSession(activeSession.value)) return displayContent(text, messageId);
  const offers = findOfferSpans(text, declinedEntries.value);
  return markChatHtml(
    text,
    viewValues.value,
    (raw, name, index) => {
      const chosen = messageForms.value[messageId]?.[`${name.toLocaleLowerCase()}#${index}`];
      if (chosen && chosen.trim()) return chosen;
      return restoreValuesWithCase(raw, dialogTokenLookup);
    },
    offers,
    isAutoToken,
  );
}

/**
 * Перевести диалог в защищённый режим или вернуть к обычному тексту.
 *
 * Работает и на экране «Новый диалог»: записи ещё нет — включаем намерение,
 * оно применится к сессии при первой отправке. Пустой справочник не помеха:
 * первый токен человек как раз и делает из выделения в поле ввода.
 */
/** Переключение уже идёт: второй клик не должен запускать его заново. */
const tokenSwitching = ref(false);

/** Объяснение, почему защиту этого диалога снять нельзя. */
const tokenLockOpen = ref(false);
/** Причина замка: подключение агента сильнее локальных связей диалога. */
const tokenLockReason = ref<"agent" | "links" | null>(null);
const tokenLockText = computed(() =>
  t(tokenLockReason.value === "agent" ? "chat.tokenModeAgentLocked" : "chat.tokenModeLocked"),
);

async function toggleTokenMode(): Promise<void> {
  if (busy.value || tokenSwitching.value) return;
  error.value = "";
  tokenSheetOpen.value = false;
  const session = activeSession.value;
  const next = !isTokenSession(session);
  tokenSwitching.value = true;
  try {
    // Снятие защиты смотрит только этот диалог: чужой справочник не мешает,
    // пока здесь нет ни одной связи «значение — токен».
    if (!next) {
      await ensureTokens();
      // Замок подключения сильнее локальных связей: если агент требует
      // защиту, объясняем именно его, а не пары «значение — токен».
      const reason = tokenModeLockReason(dialogTokenLinks(), agentTokenOnly.value);
      if (reason) {
        tokenLockReason.value = reason;
        tokenLockOpen.value = true;
        return;
      }
    }
    const tokensReady = ensureTokens();
    const noticeFor = () =>
      showNotice(
        next
          ? t(tokenEntries.value.length > 0 ? "chat.tokenModeOn" : "chat.tokenModeNoEntries")
          : t("chat.tokenModeOff"),
      );
    if (!session) {
      pendingTokenMode.value = next;
      await tokensReady;
      noticeFor();
      return;
    }
    const switching = setSessionTokenMode(session.id, next);
    await tokensReady;
    const result = await switching;
    noticeFor();
    // История переписана — перечитываем, чтобы лента совпала с базой.
    if (result.rewritten > 0) await loadMessages(session.id);
  } catch (e) {
    error.value = describeError(e, t);
  } finally {
    tokenSwitching.value = false;
  }
}

/** Выезжающая таблица соответствий «токен ↔ значение» — главный экран режима. */
const tokenSheetOpen = ref(false);

/** Панель «Вставить токен»: имена из справочника. */
const tokenPickOpen = ref(false);
const tokenNames = computed(() =>
  tokenEntries.value.map((item) => item.name).sort((a, b) => a.localeCompare(b, "ru")),
);

/** Открытый фрагмент `⟦…` перед кареткой: подсказка по мере набора. */
const tokenTrigger = ref<TokenTrigger | null>(null);

/** Имена в панели подсказки: от триггера — отфильтрованные, от кнопки — все. */
const tokenPickNames = computed(() => {
  const trigger = tokenTrigger.value;
  if (trigger) {
    return isTokenSession(activeSession.value) ? filterTokenNames(tokenNames.value, trigger.query) : [];
  }
  return tokenPickOpen.value ? tokenNames.value : [];
});

const tokenPickVisible = computed(
  () => tokenPickNames.value.length > 0 && (tokenTrigger.value !== null || tokenPickOpen.value),
);

function toggleTokenPick(): void {
  if (tokenEntries.value.length === 0) {
    tokenPickOpen.value = false;
    tokenSheetOpen.value = true;
    return;
  }
  tokenPickOpen.value = !tokenPickOpen.value;
}

async function leaveTokenMode(): Promise<void> {
  tokenPickOpen.value = false;
  await toggleTokenMode();
}

/** Вставить канон `⟦имя⟧` в позицию курсора и вернуть фокус в поле. */
function insertTokenName(name: string): void {
  const el = composerEl.value;
  const caret =
    el && el.selectionStart !== null
      ? toDraftOffset(el.value, el.selectionStart)
      : draft.value.length;
  const trigger = tokenTrigger.value;
  const result = trigger
    ? applyTokenPick(draft.value, caret, name, trigger)
    : insertTokenAt(draft.value, caret, name);
  // Ручной ⟦имя⟧ встал в середину текста: одноимённые справа стали на номер
  // дальше, их запомненные формы тоже переезжают.
  const tokenLength = formatToken(name).length;
  shiftForms(
    tokenForms,
    name,
    tokenIndexAt(result.text, name, Math.max(0, result.caret - tokenLength)),
  );
  draft.value = result.text;
  tokenTrigger.value = null;
  tokenPickOpen.value = false;
  if (compact.value && !composerOpen.value) composerOpen.value = true;
  void nextTick(() => {
    const area = composerEl.value;
    if (!area) return;
    const pos = toVisibleOffset(draft.value, result.caret);
    area.focus();
    area.setSelectionRange(pos, pos);
  });
}

/** Ввод в поле: в токены превращаются только значения этого диалога и общие. */
function onComposerInput(event: Event): void {
  const el = event.target as HTMLTextAreaElement | null;
  const typed = composerField.value || el?.value || "";
  const visibleCaret = el && el.selectionStart !== null ? el.selectionStart : typed.length;
  // Черновик = токены. Поле при этом не переписываем: всё, что набрал человек,
  // остаётся как есть, каретка никуда не прыгает. Исходные формы, которые поле
  // показало значениями, запоминаем: переключение на токены и обратно не должно
  // «переодевать» набранное в канон справочника.
  const typedHits: Array<{ name: string; form: string }> = [];
  const nextDraft = draftText(
    typed,
    displayValues.value,
    (hit) => typedHits.push(hit),
    sessionEntries.value,
  );
  if (typedHits.length > 0) applyForms(tokenForms, nextDraft, typedHits);
  if (nextDraft !== draft.value) {
    draftFromField = true;
    draft.value = nextDraft;
    // Страховка: если наблюдатель не сработал, флаг не должен залипнуть.
    void nextTick(() => {
      draftFromField = false;
    });
  }
  const caret = toDraftOffset(typed, visibleCaret);
  tokenTrigger.value = findTokenTrigger(draft.value, caret);
  if (tokenTrigger.value) void ensureTokens();
  // Выделение пересчитываем ПОСЛЕ того, как черновик обновился: плашка живёт
  // на смещениях в черновике, и пересчёт по прежнему тексту сдвигал её.
  // Раньше здесь стоял clearSelection() — на телефоне ввод и выделение идут
  // вместе (двойной тап, «выделить всё», правка), и плашка не появлялась.
  if (selectionRange.value || hasComposerSelection()) onComposerSelectSoon();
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

/* ── Подтверждение отправки и действия с выделением ───────────────────── */

/** Коды ошибок справочника → ключи текстов. */
const TOKEN_ERROR_KEYS: Record<string, string> = {
  name_required: "tokens.error.name_required",
  name_invalid: "tokens.error.name_invalid",
  name_duplicate: "tokens.error.name_duplicate",
  value_required: "tokens.error.value_required",
  save_failed: "tokens.error.save_failed",
  insecure_context: "tokens.error.insecure_context",
};

function describeTokenError(code: string): string {
  const key = TOKEN_ERROR_KEYS[code];
  return key ? t(key as Parameters<typeof t>[0]) : t("tokens.error.save_failed");
}

/** Первая отправка в токеновом диалоге ждёт подтверждения. */
const pendingTokenSend = ref(false);
/** Подтверждение, данное на экране нового диалога: переносим в запись при создании. */
let pendingTokenSendAck = false;
/** Выделенный фрагмент поля ввода — плашка живёт под полем, не у выделения. */
const selectionRange = ref<{ start: number; end: number; text: string } | null>(null);
/** Имя нового токена, когда выделенного фрагмента ещё нет в справочнике. */
const selectionName = ref("");
/** Новый токен: искать значение с учётом регистра. Свойство записи, по умолчанию выкл. */
const selectionCaseSensitive = ref(false);
/** Новый токен общий: его значение подсвечивается и в других диалогах. */
const selectionShared = ref(false);
/**
 * Токены, созданные на ещё не сохранённом диалоге. После первой отправки
 * привязываются к новой сессии и больше не светятся в чужих.
 */
const pendingSessionTokenIds = ref<string[]>([]);

/** Привязка нового токена: к открытому диалогу либо пометка «общий». */
function scopeForNewToken(shared: boolean): { sessionId?: string; shared: boolean } {
  const sessionId = activeSessionId.value ?? undefined;
  return sessionId ? { sessionId, shared } : { shared };
}

/** Токен с пустого диалога держим, пока диалог не сохранится. */
function noteSessionToken(entry: TokenEntry): void {
  if (entry.shared || entry.sessionId || activeSessionId.value) return;
  if (pendingSessionTokenIds.value.includes(entry.id)) return;
  pendingSessionTokenIds.value = [...pendingSessionTokenIds.value, entry.id];
}
/** Фрагмент, для которого имя уже предложено: повторные события `select`
 *  не должны затирать то, что человек успел ввести. */
const selectionSource = ref("");
/** Подтверждение замены известного значения: карточку имени не показываем. */
const selectionConfirm = ref<TokenEntry | null>(null);

/** Запись справочника, совпадающая с текущим выделением. */
const selectionMatch = computed(() => {
  const range = selectionRange.value;
  if (!range) return null;
  return findSelectionEntry(range.text, declinedEntries.value);
});

/** Выделен ровно канонический токен этой записи — заменять нечего. */
const selectionAlreadyToken = computed(() => {
  const range = selectionRange.value;
  const match = selectionMatch.value;
  if (!range || !match) return false;
  return range.text.trim() === formatToken(match.name);
});

function clearSelection(): void {
  selectionRange.value = null;
  selectionName.value = "";
  selectionCaseSensitive.value = false;
  selectionShared.value = false;
  selectionSource.value = "";
  selectionConfirm.value = null;
}

/**
 * В поле реально что-то выделено.
 *
 * Плашка живёт на смещениях в черновике, а не на живом выделении: после
 * программной вставки токена поле перерисовывается и выделение пропадает,
 * хотя действовать ещё есть над чем. Поэтому при вводе смотрим и на поле.
 */
function hasComposerSelection(): boolean {
  const el = composerEl.value;
  if (!el) return false;
  return (el.selectionEnd ?? 0) > (el.selectionStart ?? 0);
}

/** Токены, которые уже стоят в этом диалоге: ими можно закрыть другое слово. */
const dialogTokenNames = computed(() => {
  const id = activeSessionId.value;
  const chunks = messages.value.filter((item) => item.sessionId === id).map((item) => item.content);
  chunks.push(draft.value);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const chunk of chunks) {
    for (const token of parseTokens(chunk)) {
      const key = token.name.toLocaleLowerCase();
      if (!token.name || seen.has(key)) continue;
      seen.add(key);
      names.push(token.name);
    }
  }
  return names;
});

/**
 * Что предложить в плашке: записи справочника как есть и основы
 * («имя», «компания») со следующим свободным номером. Одинаковые имена
 * не повторяются. Случайные токены из текста, которых нет ни там, ни там,
 * не предлагаются.
 */
const nameSuggestions = computed(() => {
  const numbered = suggestBaseNames(loadNameBases(), [...tokenNames.value, ...dialogTokenNames.value]);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of [...tokenNames.value, ...numbered]) {
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
});

/**
 * Подсказки двумя группами, как было раньше: сначала записи справочника
 * (сплошная рамка), потом имена, которые уже встречаются в этом диалоге
 * (пунктир). Имя, попавшее в обе группы, показываем только в справочнике.
 */
const nameSuggestionGroups = computed(() => {
  const dictionary: string[] = [];
  const known = new Set<string>();
  for (const name of nameSuggestions.value) {
    known.add(name.toLocaleLowerCase());
    dictionary.push(name);
  }
  const dialog: string[] = [];
  for (const name of dialogTokenNames.value) {
    const key = name.toLocaleLowerCase();
    if (!name || known.has(key)) continue;
    known.add(key);
    dialog.push(name);
  }
  return { dictionary, dialog };
});

/** Имена, заданные только в этом диалоге: справочник их не знает. */
const pendingAliases = ref<{ name: string; source: string }[]>([]);

const dialogAliases = computed(() => {
  const session = sessions.value.find((item) => item.id === activeSessionId.value);
  return session?.tokenAliases ?? pendingAliases.value;
});

/**
 * Значения, которые этот диалог имеет право показывать и подсвечивать:
 * свои токены, общие и токены ещё не сохранённого диалога.
 */
const sessionEntries = computed(() => {
  const sessionId = activeSessionId.value;
  const pending = new Set(pendingSessionTokenIds.value);
  return tokenEntries.value.filter((entry) => {
    if (tokenInSession(entry, sessionId)) return true;
    return sessionId === null && pending.has(entry.id);
  });
});

/** Имена записей, созданных автоскрытием: в подсветке у них свой цвет. */
const autoTokenNames = computed(() => {
  const names = new Set<string>();
  for (const entry of sessionEntries.value) {
    if (entry.source === "auto") names.add(tokenNameKey(entry.name));
  }
  return names;
});

/** Токен поставлен программой, а не человеком. */
function isAutoToken(name: string): boolean {
  return autoTokenNames.value.has(tokenNameKey(name));
}

function dialogTokenLookup(name: string): string | undefined {
  const key = tokenNameKey(name);
  const direct = sessionEntries.value.find((entry) => tokenNameKey(entry.name) === key);
  if (direct) return direct.value;
  const alias = aliasByName(dialogAliases.value, name);
  if (!alias) return undefined;
  const sourceKey = tokenNameKey(alias.source);
  return sessionEntries.value.find((entry) => tokenNameKey(entry.name) === sourceKey)?.value;
}

/**
 * Связи этого диалога: токен справочника уже стоит в тексте
 * или для записи задано имя только этого диалога.
 * Справочник другого диалога защиту здесь не держит.
 */
function dialogTokenLinks(): string[] {
  const dict = new Set(tokenNames.value.map((name) => name.toLocaleLowerCase()));
  const seen = new Set<string>();
  const links: string[] = [];
  for (const alias of dialogAliases.value) {
    const key = alias.source.toLocaleLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    links.push(alias.name);
  }
  for (const name of dialogTokenNames.value) {
    const key = name.toLocaleLowerCase();
    if (!dict.has(key) || seen.has(key)) continue;
    seen.add(key);
    links.push(name);
  }
  return links;
}

async function saveDialogAlias(name: string, source: string): Promise<void> {
  if (tokenNameKey(name) === tokenNameKey(source)) return;
  const id = activeSessionId.value;
  if (!id) {
    pendingAliases.value = upsertAlias(pendingAliases.value, name, source);
    return;
  }
  await setSessionTokenAlias(id, name, source);
}

/** Имя из плашки: чужая запись справочника не переписывается. */
async function commitDialogName(name: string, source: string): Promise<string | null> {
  const next = name.trim();
  if (!isValidTokenName(next)) return null;
  const other = tokenEntryByName(next);
  if (other && tokenNameKey(other.name) !== tokenNameKey(source)) {
    error.value = t("tokens.error.name_duplicate");
    return null;
  }
  await saveDialogAlias(next, source);
  return next;
}

/**
 * Выделение изменилось: показать плашку под полем.
 *
 * Плашка только в защищённом режиме. В обычном диалоге выделение текста
 * ничего не предлагает.
 */
/**
 * Замер высоты поля на мгновение обнуляет textarea. Событие select в этот
 * момент видит пустое выделение и закрывало плашку, которую только что открыли.
 */
let measuringComposer = false;
/** Палец ещё на поле: пустое выделение в начале жеста — не тап и не сброс плашки. */
let composerPointerDown = false;

function onComposerPointerDown(): void {
  composerPointerDown = true;
  holdVoiceSend();
}

function onComposerPointerUp(): void {
  composerPointerDown = false;
  onComposerRelease();
}

function onComposerSelect(): void {
  // Вхождение выбрано программно стрелкой плашки — серию не сбрасываем.
  // Замер высоты тоже двигает выделение сам и не должен закрывать плашку.
  if (occurrencePicking || measuringComposer) return;
  if (!isTokenSession(activeSession.value)) {
    clearSelection();
    finishOccurrences();
    fieldPick.value = null;
    fieldPickAnchor.value = null;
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
    // Жест ещё не закончен: маркеры выделения двигаются после pointerup.
    if (composerPointerDown) return;
    // Выделения нет — закрываем серию только если плашка и была про серию.
    if (occurrenceTotal.value === 0) clearSelection();
    // Тап по полю без выделения: что под пальцем — токен или значение?
    void pickComposerFragment();
    return;
  }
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
  // Края из пробелов и перевода строки не входят в фрагмент: иначе выделение
  // имени захватывает строку ниже и подсветка садится не на имя.
  const rawSlice = draft.value.slice(lo, hi);
  const lead = rawSlice.length - rawSlice.trimStart().length;
  const trail = rawSlice.length - rawSlice.trimEnd().length;
  const start = lo + lead;
  const end = hi - trail;
  const text = draft.value.slice(start, end);
  // Выделение ровно подсвеченного блока — то же облачко, что и по клику.
  let covered = describeFieldPick(draft.value, start, declinedEntries.value);
  if (!covered && start > 0) covered = describeFieldPick(draft.value, start - 1, declinedEntries.value);
  const coveredText = covered ? draft.value.slice(covered.start, covered.end).trim() : "";
  // Жёлтое значение в одном месте — облачко с готовым токеном, без переименования.
  // Токен и жёлтое в нескольких местах — плашка под полем.
  if (covered && text === coveredText && !covered.tokenized && plainOccurrenceCount(text) <= 1) {
    fieldPick.value = covered;
    clearSelection();
    finishOccurrences();
    return;
  }
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  if (text.length < 2) {
    clearSelection();
    return;
  }
  void ensureTokens();
  const known = findSelectionEntry(text, declinedEntries.value);
  selectionRange.value = { start, end, text };
  if (known) {
    selectionName.value = known.name;
  } else if (selectionSource.value !== text) {
    selectionName.value = "";
  }
  selectionSource.value = text;
  selectionConfirm.value = null;
  // Выделен сам токен: панель добавления с переименованием, без серии замен.
  if (known && text.trim() === formatToken(known.name)) {
    finishOccurrences();
    return;
  }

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

/**
 * Выделение с задержкой: на телефоне маркеры выделения двигаются после
 * pointerup/touchend, а событие select приходит не во всех WebView.
 *
 * Задержка короткая: человек ждёт плашку сразу после того, как отпустил
 * палец. Ошибка в 120 мс превращалась в «облачко появилось не всегда» —
 * следующее событие сбрасывало таймер, а последнее приходило уже без
 * выделения.
 */
let selectionTimer = 0;

function onComposerSelectSoon(): void {
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(onComposerSelect, 40);
}

/**
 * Второй шанс для выделения: на телефоне маркеры двигаются ещё какое-то
 * время после отпускания пальца. Через 180 мс перечитываем выделение один
 * раз — без этого плашка иногда не появлялась вовсе.
 */
let selectionRetry = 0;

function onComposerSelectLater(): void {
  window.clearTimeout(selectionRetry);
  selectionRetry = window.setTimeout(onComposerSelect, 180);
}

/** Любое отпускание в поле: короткая проверка и одна отложенная. */
function onComposerRelease(): void {
  onComposerSelectSoon();
  onComposerSelectLater();
}


/**
 * Исходная форма каждого токена: «вклада ВТБ» → ⟦вклад⟧.
 *
 * Снимаем токенизацию — возвращаем ровно то, что человек написал, а не канон
 * справочника. Живёт в памяти экрана: на диск значения не попадают.
 */
const tokenForms: FormStore = new Map<string, string>();
/** Map сам по себе не реактивен: без этого подсветка не видит смену написания. */
const formRevision = ref(0);
function touchForms(): void {
  formRevision.value += 1;
}


/** Все написания записи: значение и варианты, без падежей словаря. */
function spellingsOf(name: string): string[] {
  const entry = tokenEntryByName(name);
  if (!entry) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of [entry.value, ...(entry.variants ?? [])]) {
    const text = String(item ?? "").trim();
    const key = text.toLocaleLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    list.push(text);
  }
  return list;
}

/**
 * Облачко в ленте: те же написания и крестик, что у поля ввода.
 * Координаты — у выделения или у клика по подсветке.
 */
/**
 * Облачко в ленте: те же написания и крестик, что у поля ввода.
 * Место считается по подсветке: прокрутка и клавиатура его не отрывают.
 */
const chatPick = ref<{
  messageId: string;
  name: string;
  start: number;
  end: number;
  /** Красная подсветка: токен уже стоит. Жёлтая — только предложение заменить. */
  tokenized: boolean;
} | null>(null);
const chatSpellings = computed(() => spellingsOf(chatPick.value?.name ?? ""));

/** Куда встало облачко ленты: считаем по месту подсветки, не по точке тапа. */
const chatPickAnchor = ref<{ left: number; top: number; below: boolean } | null>(null);
const chatPickBox = ref<HTMLElement | null>(null);
/** Подсветка, за которой держится облачко: переживает перерисовку ленты. */
let chatPickMark: HTMLElement | null = null;
let chatPickFrame = 0;

/** Подсветка, у которой открыто облачко: после перерисовки ищем её заново. */
function chatMarkElement(pick: {
  messageId: string;
  start: number;
  end: number;
}): HTMLElement | null {
  if (chatPickMark?.isConnected) return chatPickMark;
  chatPickMark = null;
  const host = document.querySelector(`[data-message-id="${pick.messageId}"]`);
  if (!(host instanceof HTMLElement)) return null;
  for (const mark of host.querySelectorAll<HTMLElement>(".md-token, .md-offer")) {
    if (Number(mark.dataset.start) === pick.start && Number(mark.dataset.end) === pick.end) {
      return mark;
    }
  }
  return null;
}

/**
 * Облачко ленты держится за подсветку: прокрутка, клавиатура и поворот экрана
 * его не отрывают. Подсветки нет (сообщение переписали) — облачко гасим,
 * иначе оно висело бы над чужим текстом.
 */
async function placeChatPick(): Promise<void> {
  const pick = chatPick.value;
  if (!pick) {
    chatPickMark = null;
    chatPickAnchor.value = null;
    return;
  }
  await nextTick();
  if (!chatPick.value) return;
  const mark = chatMarkElement(pick);
  if (!mark) {
    chatPickMark = null;
    chatPickAnchor.value = null;
    chatPick.value = null;
    return;
  }
  const bubble = chatPickBox.value;
  if (!bubble) return;
  const rect = mark.getBoundingClientRect();
  const placement = placeBubble({
    wordLeft: rect.left + rect.width / 2,
    wordTop: rect.top,
    lineHeight: rect.height,
    bubbleWidth: bubble.offsetWidth,
    bubbleHeight: bubble.offsetHeight,
    boxWidth: window.innerWidth,
    inset: 8,
  });
  const limit = Math.max(8, keyboardBottom.value - bubble.offsetHeight - 8);
  chatPickAnchor.value = {
    left: placement.left,
    top: Math.min(placement.top, limit),
    below: placement.below,
  };
}

/** Не чаще раза в кадр: прокрутка ленты приходит десятками событий. */
function scheduleChatPickPlace(): void {
  if (!chatPick.value || chatPickFrame) return;
  chatPickFrame = window.requestAnimationFrame(() => {
    chatPickFrame = 0;
    void placeChatPick();
  });
}

// Кадр и ссылка на подсветку не должны переживать компонент: иначе после
// размонтирования rAF дёргает уже несуществующий чат.
onBeforeUnmount(() => {
  if (chatPickFrame) window.cancelAnimationFrame(chatPickFrame);
  chatPickFrame = 0;
  chatPickMark = null;
});

function openChatMark(mark: HTMLElement, messageId: string): boolean {
  const name = mark.dataset.name ?? "";
  const start = Number(mark.dataset.start);
  const end = Number(mark.dataset.end);
  if (!name || !Number.isFinite(start) || !Number.isFinite(end)) return false;
  chatPickMark = mark;
  chatPick.value = {
    messageId,
    name,
    start,
    end,
    tokenized: mark.classList.contains("md-token"),
  };
  void placeChatPick();
  return true;
}

/** Жёлтая подсветка в ленте: поставить токен вместо значения. */
function applyChatToken(): void {
  const pick = chatPick.value;
  if (!pick || pick.tokenized) return;
  const message = messages.value.find((item) => item.id === pick.messageId);
  if (!message) {
    chatPick.value = null;
    return;
  }
  const slice = message.content.slice(pick.start, pick.end);
  const token = formatToken(pick.name);
  const next = message.content.slice(0, pick.start) + token + message.content.slice(pick.end);
  const index = tokenIndexAt(next, pick.name, pick.start);
  const key = `${pick.name.toLocaleLowerCase()}#${index}`;
  const bag = { ...(messageForms.value[pick.messageId] ?? {}), [key]: slice };
  messageForms.value = { ...messageForms.value, [pick.messageId]: bag };
  void editMessage(pick.messageId, next);
  chatPick.value = null;
}

/** Другое написание в этом месте сообщения. Токен остаётся, меняется видимый текст. */
function applyChatSpelling(spelling: string): void {
  const pick = chatPick.value;
  const text = spelling.trim();
  if (!pick || !text) return;
  const message = messages.value.find((item) => item.id === pick.messageId);
  if (!message) {
    chatPick.value = null;
    return;
  }
  const slice = message.content.slice(pick.start, pick.end);
  const tokenized = slice.startsWith("⟦");
  if (tokenized) {
    const index = tokenIndexAt(message.content, pick.name, pick.start);
    const key = `${pick.name.toLocaleLowerCase()}#${index}`;
    const bag = { ...(messageForms.value[pick.messageId] ?? {}), [key]: text };
    messageForms.value = { ...messageForms.value, [pick.messageId]: bag };
  } else {
    const next = message.content.slice(0, pick.start) + text + message.content.slice(pick.end);
    void editMessage(pick.messageId, next);
  }
  chatPick.value = null;
}

/** Крестик в ленте: снять токен в этом месте или просто закрыть облачко. */
function dismissChatPick(): void {
  const pick = chatPick.value;
  if (!pick) return;
  const message = messages.value.find((item) => item.id === pick.messageId);
  const slice = message?.content.slice(pick.start, pick.end) ?? "";
  if (message && slice.startsWith("⟦")) {
    const index = tokenIndexAt(message.content, pick.name, pick.start);
    const key = `${pick.name.toLocaleLowerCase()}#${index}`;
    const form = messageForms.value[pick.messageId]?.[key];
    const value = form && form.trim() ? form : tokenEntryByName(pick.name)?.value ?? slice;
    const next = message.content.slice(0, pick.start) + value + message.content.slice(pick.end);
    void editMessage(pick.messageId, next);
  }
  chatPick.value = null;
}

/** Спрятать облачко, не меняя текст: Esc и клик мимо. */
function hideTokenPicks(): void {
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  chatPickMark = null;
  chatPickAnchor.value = null;
  chatPick.value = null;
}

/** Перетаскивание выделения мышью/пальцем: поле ввода или лента сообщений. */
function onDocSelectionChange(): void {
  if (measuringComposer) return;
  const el = composerEl.value;
  if (el && document.activeElement === el) {
    onComposerSelectSoon();
    return;
  }
  onFeedSelectSoon();
}

/* ── Выделение в ленте: токен из текста сообщения ─────────────────────── */

/**
 * Выделенный фрагмент сообщения ленты.
 *
 * Плашка под полем ввода живёт только в открытом поле, а на телефоне человек
 * часто выделяет значение прямо в ответе агента. Поэтому у ленты своя плашка:
 * известное значение — заменить в этом сообщении, новое — записать в справочник.
 */
const feedSelection = ref<{ messageId: string; text: string } | null>(null);
/** Имя нового токена для фрагмента из ленты. */
const feedName = ref("");
/** Новый токен из ленты — общий для всех диалогов. */
const feedShared = ref(false);

/** Запись справочника, совпадающая с выделением в ленте. */
const feedMatch = computed(() => {
  const picked = feedSelection.value;
  if (!picked) return null;
  return findSelectionEntry(picked.text, declinedEntries.value);
});

/** Выделен ровно канонический токен — заменять в сообщении нечего. */
const feedAlreadyToken = computed(() => {
  const picked = feedSelection.value;
  const match = feedMatch.value;
  if (!picked || !match) return false;
  return picked.text.trim() === formatToken(match.name);
});

/**
 * Плашка ленты.
 *
 * Жёлтое значение с одним вхождением закрывает облачко — панель «заменить»
 * для него не нужна. Несколько вхождений — панель замены без переименования.
 * Выделенный токен — панель добавления, в ней можно задать имя диалога.
 */
const feedPanel = computed(() => {
  const picked = feedSelection.value;
  if (!picked || !isTokenSession(activeSession.value)) return false;
  if (feedAlreadyToken.value) return true;
  if (!feedMatch.value) return true;
  return plainOccurrenceCount(picked.text) > 1;
});

async function applyFeedDialogName(): Promise<void> {
  const match = feedMatch.value;
  if (!match) return;
  const name = await commitDialogName(feedName.value, match.name);
  if (!name) return;
  await replaceSelectionInMessage(name);
}

function clearFeedSelection(): void {
  feedSelection.value = null;
  feedName.value = "";
  feedShared.value = false;
}

/** Что выделено в ленте: текст и сообщение, внутри которого он лежит. */
function onFeedSelect(): void {
  if (!isTokenSession(activeSession.value)) {
    clearFeedSelection();
    return;
  }
  const el = composerEl.value;
  if (el && document.activeElement === el) return;
  // Тап по полю самой плашки сбрасывает выделение в ленте, но закрывать её
  // из-за этого нельзя: поле с набранным именем исчезало из-под пальца.
  if ((document.activeElement as HTMLElement | null)?.closest?.(".chat-panel__selection")) {
    return;
  }
  const sel = window.getSelection?.();
  const text = sel?.toString().trim() ?? "";
  if (!sel || sel.rangeCount === 0 || text.length < 2 || text.length > 300) {
    // Тап по токену сам открыл плашку — пустое выделение её не закрывает.
    if (Date.now() >= feedTapUntil) clearFeedSelection();
    return;
  }
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const host = element?.closest?.("[data-message-id]") as HTMLElement | null;
  const messageId = host?.dataset?.messageId ?? "";
  if (!messageId) {
    clearFeedSelection();
    return;
  }
  const mark = element?.closest?.(".md-token, .md-offer") as HTMLElement | null;
  // Жёлтое одно значение — облачко с готовым токеном, без поля переименования.
  // Токен и жёлтое с несколькими вхождениями идут в плашку под полем.
  if (mark?.classList.contains("md-offer") && plainOccurrenceCount(text) <= 1) {
    if (openChatMark(mark, messageId)) {
      clearFeedSelection();
      return;
    }
  } else if (mark) {
    chatPick.value = null;
  }
  void ensureTokens();
  const changed =
    feedSelection.value?.messageId !== messageId || feedSelection.value?.text !== text;
  feedSelection.value = { messageId, text };
  if (changed) {
    const known = findSelectionEntry(text, declinedEntries.value);
    feedName.value = known ? known.name : "";
  }
}

let feedSelectTimer = 0;

/** Выделение в ленте с задержкой: на телефоне маркеры двигаются после touchend. */
function onFeedSelectSoon(): void {
  window.clearTimeout(feedSelectTimer);
  feedSelectTimer = window.setTimeout(onFeedSelect, 120);
}

/** Тап по токену: до этого момента пустое выделение не закрывает плашку. */
let feedTapUntil = 0;

/**
 * Токен под пальцем или курсором.
 *
 * На телефоне тап не создаёт выделения, поэтому ⟦имя⟧ в сообщении ищем по
 * каретке в точке нажатия: попали внутрь ⟦…⟧ — открываем ту же плашку, что
 * и при выделении.
 */
function tokenAtPoint(x: number, y: number): { messageId: string; text: string } | null {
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

/** Тап по ⟦токену⟧ в ленте открывает плашку с парой «токен ↔ значение». */
function pickTokenAt(x: number, y: number): boolean {
  if (!isTokenSession(activeSession.value)) return false;
  const picked = tokenAtPoint(x, y);
  if (!picked) return false;
  const known = findSelectionEntry(picked.text, declinedEntries.value);
  if (!known) return false;
  void ensureTokens();
  feedTapUntil = Date.now() + 500;
  feedSelection.value = picked;
  feedName.value = known.name;
  return true;
}

/* ── Вхождения значения: стрелки и «Заменить все» ─────────────────────── */

/** Куда указывает текущее вхождение: поле ввода или сообщение ленты. */
interface OccurrenceTarget {
  scope: "draft" | "message";
  messageId?: string;
  role?: Message["role"];
  start: number;
  end: number;
}

const occurrenceList = ref<OccurrenceTarget[]>([]);
const occurrenceIndex = ref(0);
/** Значение, по которому идёт серия замен, и токен, которым заменяем. */
const occurrenceNeedle = ref("");
const occurrenceToken = ref("");
/** Сколько вхождений заменить нельзя: внутри токена, внутри слова, вне режима. */
const occurrenceBlocked = ref({ token: 0, word: 0, mode: 0 });
/** Подсвеченное сообщение ленты — чтобы было видно, какое вхождение меняем. */
const occurrenceMessageId = ref("");
/**
 * Учитывать регистр при поиске вхождений — свойство самого токена, а не
 * диалога и не серии замен: для одной записи «ВТБ» и «втб» — одно значение,
 * для другой — разные. По умолчанию выключено (регистр не важен).
 */
const occurrenceCaseSensitive = computed(
  () => tokenEntryByName(occurrenceToken.value)?.caseSensitive === true,
);
/** Выбор вхождения сделан программно: событие `select` не должно сбрасывать серию. */
let occurrencePicking = false;

const occurrenceTotal = computed(() => occurrenceList.value.length);
const occurrenceCurrent = computed(() => occurrenceList.value[occurrenceIndex.value] ?? null);

/**
 * Плашка под полем: новое слово, выделенный токен или серия замен.
 *
 * Одно известное жёлтое значение панель «заменить» не открывает — его
 * закрывает облачко. Несколько вхождений — панель замены. Выделенный токен
 * открывает панель добавления, там же его можно переименовать.
 */
const selectionBanner = computed(() => {
  if (!isTokenSession(activeSession.value)) return false;
  if (pendingTokenSend.value) return false;
  if (selectionAlreadyToken.value) return true;
  if (selectionRange.value && !selectionMatch.value) return true;
  return (Boolean(selectionMatch.value) || Boolean(occurrenceToken.value)) && occurrenceTotal.value > 1;
});

const bannerFragment = computed(() => selectionRange.value?.text ?? occurrenceNeedle.value);
const bannerToken = computed(() => selectionMatch.value?.name ?? occurrenceToken.value);

/** Где находится текущее вхождение — подпись в плашке. */
const bannerScope = computed(() => {
  const target = occurrenceCurrent.value;
  if (!target || target.scope !== "message") return "";
  return target.role === "user" ? t("chat.tokens.inMyMessage") : t("chat.tokens.inAgentMessage");
});

/** Что именно не заменяется и почему. */
const occurrenceBlockedHint = computed(() => {
  const blocked = occurrenceBlocked.value;
  const parts: string[] = [];
  if (blocked.mode > 0) parts.push(t("chat.tokens.agentNeedsMode"));
  if (blocked.token > 0) parts.push(t("chat.tokens.blockedToken", { count: blocked.token }));
  if (blocked.word > 0) parts.push(t("chat.tokens.blockedWord", { count: blocked.word }));
  return parts.join(" · ");
});

/** Сколько раз значение встречается в поле и в текстовых сообщениях диалога. */
function plainOccurrenceCount(needle: string): number {
  const clean = needle.trim();
  if (clean.length < 2) return 0;
  const options = { caseSensitive: false as const };
  let count = 0;
  for (const hit of findOccurrences(draft.value, clean, options)) {
    if (!hit.blocked) count += 1;
  }
  if (!isTokenSession(activeSession.value)) return count;
  for (const message of messages.value) {
    if ((message.kind && message.kind !== "text") || !message.content) continue;
    for (const hit of findOccurrences(message.content, clean, options)) {
      if (!hit.blocked) count += 1;
    }
  }
  return count;
}

/** Все вхождения значения: поле ввода и текстовые сообщения открытого диалога. */
function collectOccurrences(needle: string): {
  items: OccurrenceTarget[];
  blocked: { token: number; word: number; mode: number };
} {
  const items: OccurrenceTarget[] = [];
  const blocked = { token: 0, word: 0, mode: 0 };
  const findOptions = { includeBlocked: true, caseSensitive: occurrenceCaseSensitive.value };
  for (const hit of findOccurrences(draft.value, needle, findOptions)) {
    if (hit.blocked) blocked[hit.blocked] += 1;
    else items.push({ scope: "draft", start: hit.start, end: hit.end });
  }
  // В ответах агента заменяем только в защищённом режиме: иначе в ленте
  // появился бы ⟦токен⟧, который диалог не расшифровывает.
  const tokenSession = isTokenSession(activeSession.value);
  for (const message of messages.value) {
    if ((message.kind && message.kind !== "text") || !message.content) continue;
    for (const hit of findOccurrences(message.content, needle, findOptions)) {
      if (hit.blocked) blocked[hit.blocked] += 1;
      else if (!tokenSession) blocked.mode += 1;
      else
        items.push({
          scope: "message",
          messageId: message.id,
          role: message.role,
          start: hit.start,
          end: hit.end,
        });
    }
  }
  return { items, blocked };
}

/** Показать текущее вхождение в поле ввода или прокрутить к сообщению. */
async function highlightOccurrence(): Promise<void> {
  const target = occurrenceCurrent.value;
  if (!target) return;
  if (target.scope === "draft") {
    occurrenceMessageId.value = "";
    const area = composerEl.value;
    if (!area) return;
    occurrencePicking = true;
    area.focus();
    area.setSelectionRange(
      visibleOffsetForDraft(draft.value, target.start, displayValues.value, formLookup(tokenForms), dialogTokenLookup),
      visibleOffsetForDraft(draft.value, target.end, displayValues.value, formLookup(tokenForms), dialogTokenLookup),
    );
    window.setTimeout(() => {
      occurrencePicking = false;
    }, 260);
    return;
  }
  occurrenceMessageId.value = target.messageId ?? "";
  await nextTick();
  const host = document.querySelector(
    `.chat-panel__message[data-message-id="${target.messageId}"]`,
  );
  host?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Пересчитать вхождения. `highlight` — показать текущее (после замены). */
function refreshOccurrences(index = 0, highlight = true): number {
  const needle = occurrenceNeedle.value;
  if (!needle) return 0;
  const { items, blocked } = collectOccurrences(needle);
  occurrenceList.value = items;
  occurrenceBlocked.value = blocked;
  occurrenceIndex.value = items.length === 0 ? 0 : Math.min(Math.max(index, 0), items.length - 1);
  if (items.length === 0) {
    occurrenceMessageId.value = "";
    return 0;
  }
  if (highlight) void highlightOccurrence();
  return items.length;
}

/** Серия началась: первое вхождение уже заменено токеном. */
function startOccurrences(needle: string, name: string): void {
  occurrenceNeedle.value = needle;
  occurrenceToken.value = name;
  refreshOccurrences(0);
}

/** Закрыть серию: плашка остаётся только у выделения. */
function finishOccurrences(): void {
  occurrenceList.value = [];
  occurrenceIndex.value = 0;
  occurrenceNeedle.value = "";
  occurrenceToken.value = "";
  occurrenceBlocked.value = { token: 0, word: 0, mode: 0 };
  occurrenceMessageId.value = "";
  pendingReplaceAll.value = false;
  pendingReplaceAllCount.value = 0;
}

function dismissSelection(): void {
  clearSelection();
  clearFeedSelection();
  finishOccurrences();
}

// Сменили диалог — серия замен и плашка ленты относились к прежнему.
watch(activeSessionId, () => {
  finishOccurrences();
  clearFeedSelection();
});

/** Стрелки: по кругу от второго вхождения до последнего. */
function stepOccurrence(delta: number): void {
  if (occurrenceTotal.value === 0) return;
  occurrenceIndex.value = stepIndex(occurrenceIndex.value, occurrenceTotal.value, delta);
  void highlightOccurrence();
}

/** Серия начата кнопкой «Заменить все» — берём значение из выделения. */
function ensureOccurrenceState(): boolean {
  if (occurrenceNeedle.value && occurrenceToken.value) return true;
  const range = selectionRange.value;
  // Только существующая запись: подставлять ⟦имя⟧, которого нет в справочнике,
  // нельзя — агент получил бы токен без значения.
  const name = selectionMatch.value?.name ?? "";
  if (!range || !name) return false;
  occurrenceNeedle.value = range.text;
  occurrenceToken.value = name;
  if (occurrenceList.value.length === 0) refreshOccurrences(0, false);
  return true;
}

/** Заменить текущее вхождение и перейти к следующему. */
async function replaceCurrentOccurrence(): Promise<void> {
  if (!ensureOccurrenceState()) return;
  const target = occurrenceCurrent.value;
  const name = occurrenceToken.value;
  if (!target || !name) return;
  const insert = formatToken(name);
  if (target.scope === "draft") {
    // Исходная форма — чтобы снятие токенизации вернуло текст как был.
    rememberForm(
      tokenForms,
      draft.value,
      name,
      target.start,
      draft.value.slice(target.start, target.end),
    );
    draft.value = replaceSpan(draft.value, target.start, target.end, insert);
    clearSelection();
    await nextTick();
    if (refreshOccurrences(occurrenceIndex.value) === 0) finishOccurrences();
    return;
  }
  const message = messages.value.find((item) => item.id === target.messageId);
  if (!message) return;
  const updated = await editMessage(
    message.id,
    replaceSpan(message.content, target.start, target.end, insert),
  );
  if (!updated) return;
  if (refreshOccurrences(occurrenceIndex.value) === 0) finishOccurrences();
}

/**
 * Заменить все вхождения фрагмента в черновике, запомнив исходные формы.
 *
 * Идём с конца, чтобы позиции ещё не заменённых вхождений не сдвигались,
 * и запоминаем форму каждого — снятие токенизации вернёт текст как был.
 */
function replaceDraftOccurrences(
  needle: string,
  name: string,
  options: { caseSensitive?: boolean } = {},
): number {
  const hits = findOccurrences(draft.value, needle, options);
  if (hits.length === 0) return 0;
  let text = draft.value;
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    const hit = hits[i];
    rememberForm(tokenForms, text, name, hit.start, text.slice(hit.start, hit.end));
    text = replaceSpan(text, hit.start, hit.end, formatToken(name));
  }
  draft.value = text;
  return hits.length;
}

/** «Заменить все» ждёт подтверждения: сразу менять десяток вхождений нельзя. */
const pendingReplaceAll = ref(false);
/** Сколько вхождений будет заменено — число фиксируем на момент вопроса. */
const pendingReplaceAllCount = ref(0);
/** Диалог действительно в защищённом режиме: иначе серия по ленте запрещена. */
const tokenSessionNow = computed(() => isTokenSession(activeSession.value));

/** Спросить подтверждение перед «Заменить все N». */
function askReplaceAll(): void {
  if (!tokenSessionNow.value) return;
  if (occurrenceTotal.value < 2) return;
  pendingReplaceAllCount.value = occurrenceTotal.value;
  pendingReplaceAll.value = true;
}

function cancelReplaceAll(): void {
  pendingReplaceAll.value = false;
  pendingReplaceAllCount.value = 0;
}

/** «Заменить все N»: поле ввода и ответы агента разом. */
async function replaceAllOccurrences(): Promise<void> {
  pendingReplaceAll.value = false;
  if (!tokenSessionNow.value) return;
  if (!ensureOccurrenceState()) return;
  const name = occurrenceToken.value;
  const needle = occurrenceNeedle.value;
  if (!name || !needle) return;
  const insert = formatToken(name);
  const findOptions = { caseSensitive: occurrenceCaseSensitive.value };
  let replaced = 0;
  for (const message of messages.value) {
    if ((message.kind && message.kind !== "text") || !message.content) continue;
    const result = replaceAllInText(message.content, needle, insert, findOptions);
    if (result.replaced === 0) continue;
    if (await editMessage(message.id, result.text)) replaced += result.replaced;
  }
  const inDraft = replaceDraftOccurrences(needle, name, findOptions);
  if (inDraft > 0) replaced += inDraft;
  clearSelection();
  finishOccurrences();
  if (replaced > 0) notice.value = t("chat.tokens.replaced", { count: replaced });
}

/**
 * Клик по «галочке» в плашке.
 *
 * Одно вхождение — заменяем сразу, без вопроса: подтверждение нужно, когда
 * меняется несколько мест или значение уже было токеном в этом диалоге.
 * Несколько вхождений — серия замен, каждый шаг виден в тексте.
 */
function onReplaceClick(): void {
  if (occurrenceTotal.value > 1) void replaceCurrentOccurrence();
  else if (selectionMatch.value) void applySelectionToken(selectionMatch.value.name);
  else void replaceCurrentOccurrence();
}

/** Вставить токен вместо выделенного фрагмента. */
async function applySelectionToken(name: string): Promise<void> {
  const range = selectionRange.value;
  if (!range) return;
  const needle = range.text;
  // Запоминаем форму выделенного текста: крестик вернёт её, а не канон.
  rememberForm(tokenForms, draft.value, name, range.start, needle);
  const result = replaceRange(draft.value, range.start, range.end, formatToken(name));
  draft.value = result.text;
  clearSelection();
  await nextTick();
  // Поле показывает значение: сразу после вставки в нём оказался бы канон
  // справочника («вклад ВТБ»), а человек выбрал именно эту форму («вклада ВТБ»).
  // Возвращаем в поле ровно выбранное написание — иначе следующая правка поля
  // перезаписала бы форму каноном.
  syncComposerField();
  const area = composerEl.value;
  if (area) {
    const pos = toVisibleOffset(draft.value, result.caret);
    area.focus();
    area.setSelectionRange(pos, pos);
  }
  // Остальные вхождения того же значения — сразу под рукой.
  startOccurrences(needle, name);
}

/**
 * Токен поставлен, других вхождений нет — закрываем плашку сразу.
 *
 * Плашка нужна, чтобы заменить остальные вхождения; когда их нет, она
 * висела бы над полем без дела и закрывала текст.
 */
function settleOccurrences(): void {
  if (occurrenceTotal.value === 0) finishOccurrences();
}

/** Имя только для этого диалога: справочник остаётся со старым названием. */
async function applySelectionDialogName(): Promise<void> {
  const match = selectionMatch.value;
  if (!match) return;
  const name = await commitDialogName(selectionName.value, match.name);
  if (!name) return;
  await applySelectionToken(name);
  settleOccurrences();
}

function confirmSelectionReplace(): void {
  const entry = selectionConfirm.value;
  clearSelection();
  if (entry) void applySelectionToken(entry.name).then(settleOccurrences);
}

/** Неизвестный фрагмент: имя вводится прямо в плашке под полем. */
async function createTokenFromSelection(): Promise<void> {
  const range = selectionRange.value;
  const name = selectionName.value.trim();
  if (!range || !name) return;
  error.value = "";
  try {
    const existing = tokenEntryByName(name);
    if (existing) {
      const variants = [...(existing.variants ?? [])];
      const known = [existing.value, ...variants].some(
        (item) => item.trim().toLocaleLowerCase() === range.text.trim().toLocaleLowerCase(),
      );
      if (!known) variants.push(range.text.trim());
      await saveToken({
        id: existing.id,
        name: existing.name,
        value: existing.value,
        variants,
        note: existing.note,
        caseSensitive: existing.caseSensitive,
        sessionId: existing.sessionId,
        shared: existing.shared,
      });
      // Выбрано конкретное написание — в поле должно встать оно, а не канон.
      await applySelectionToken(existing.name);
      settleOccurrences();
    } else {
      const created = await saveToken({
        name,
        value: range.text,
        caseSensitive: selectionCaseSensitive.value,
        ...scopeForNewToken(selectionShared.value),
      });
      noteSessionToken(created);
      await applySelectionToken(name);
      settleOccurrences();
      notice.value = t("chat.tokens.created");
    }
  } catch (e) {
    error.value = e instanceof TokenError ? describeTokenError(e.code) : t("tokens.error.save_failed");
  }
}

/* ── Действия плашки ленты ────────────────────────────────────────────── */

/**
 * Заменить выделенный фрагмент сообщения токеном.
 *
 * В ленте текст показан человеку (значения или токены — как выбрано), поэтому
 * заменяем в отображаемом тексте и пересчитываем хранимый: в защищённом режиме
 * значения на диск не попадают.
 */
async function replaceSelectionInMessage(name?: string): Promise<void> {
  const picked = feedSelection.value;
  const entryName = name ?? feedMatch.value?.name ?? "";
  if (!picked || !entryName) return;
  const message = messages.value.find((item) => item.id === picked.messageId);
  if (!message) {
    clearFeedSelection();
    return;
  }
  const session = sessions.value.find((item) => item.id === message.sessionId);
  const shown = displayContent(message.content);
  const replaced = replaceSelectionWithToken(shown, picked.text, entryName);
  clearFeedSelection();
  if (!replaced.replaced) return;
  const nextStored = isTokenSession(session)
    ? replaceValues(replaced.text, undefined, entriesForSession(session?.id ?? null)).text
    : replaced.text;
  if (await editMessage(message.id, nextStored)) {
    notice.value = t("chat.tokens.replaced", { count: 1 });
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
  const picked = feedSelection.value;
  const match = feedMatch.value;
  if (!picked || !match) return;
  const message = messages.value.find((item) => item.id === picked.messageId);
  if (!message) {
    clearFeedSelection();
    return;
  }
  const result = replaceTokenWithValue(message.content, match.name, match.value);
  clearFeedSelection();
  if (!result.replaced) return;
  if (await editMessage(message.id, result.text)) {
    notice.value = t("chat.tokens.untokenized");
  }
}

/** Новый токен из выделения в ленте: пишем в справочник, текст не трогаем. */
async function createTokenFromFeed(): Promise<void> {
  const picked = feedSelection.value;
  const name = feedName.value.trim();
  if (!picked || !name) return;
  error.value = "";
  try {
    const existing = tokenEntryByName(name);
    if (existing) {
      const variants = [...(existing.variants ?? [])];
      const known = [existing.value, ...variants].some(
        (item) => item.trim().toLocaleLowerCase() === picked.text.trim().toLocaleLowerCase(),
      );
      if (!known) variants.push(picked.text.trim());
      await saveToken({
        id: existing.id,
        name: existing.name,
        value: existing.value,
        variants,
        note: existing.note,
        caseSensitive: existing.caseSensitive,
        sessionId: existing.sessionId,
        shared: existing.shared,
      });
      await replaceSelectionInMessage(existing.name);
    } else {
      const created = await saveToken({
        name,
        value: picked.text,
        ...scopeForNewToken(feedShared.value),
      });
      noteSessionToken(created);
      await replaceSelectionInMessage(name);
      notice.value = t("chat.tokens.created");
    }
  } catch (e) {
    error.value = e instanceof TokenError ? describeTokenError(e.code) : t("tokens.error.save_failed");
  }
}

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

/**
 * Подложка поля ввода: какие слова в нём — токены.
 *
 * У textarea нельзя покрасить часть текста, поэтому под полем лежит слой с тем
 * же шрифтом и переносами; он рисует фон под ⟦токенами⟧ (в режиме значений —
 * под их расшифровкой). Без этого в поле всё выглядит одинаково, и человек
 * не видит, где кончается текст и начинается защищённое значение.
 */
/** Записи с падежами: облачко и подсветка видят те же формы, что и отправка. */
const declinedEntries = computed(() => withDeclensions(sessionEntries.value));

/**
 * Отказ от замены: эту написанную форму больше не подсвечиваем и не предлагаем,
 * пока открыт экран. Другие формы той же записи остаются.
 */
const refusedOffers = ref<string[]>([]);

function offerKey(text: string): string {
  return text.trim().toLocaleLowerCase();
}

const offerSpans = computed(() => {
  if (!isTokenSession(activeSession.value)) return [];
  const refused = new Set(refusedOffers.value);
  return findOfferSpans(draft.value, declinedEntries.value).filter(
    (span) => !refused.has(offerKey(draft.value.slice(span.start, span.end))),
  );
});

/**
 * Находки щита ПД ещё открытым текстом: решение не принято, поэтому подсветка
 * отдельная — человек видит, что именно предлагают скрыть.
 */
const candidateSpans = computed<MarkSpan[]>(() => {
  // Находки живут на тексте, который сканировали. Человек продолжил печатать —
  // позиции сдвинулись, и подсветка попала бы на чужие слова: до свежего
  // результата кандидатов нет, панель всё равно ждёт новый скан.
  if (privacyFindText.value !== draft.value) return [];
  return privacyFindings.value.map((finding) => ({
    start: finding.start,
    end: finding.end,
    kind: "candidate" as const,
  }));
});

/** Всё, что подсвечиваем вторым слоем: значения справочника и находки щита. */
const markSpans = computed<MarkSpan[]>(() => [
  ...offerSpans.value.map((span) => ({
    start: span.start,
    end: span.end,
    kind: "offer" as const,
    name: span.name,
  })),
  ...candidateSpans.value,
]);

const highlightParts = computed(() => {
  formRevision.value;
  return isTokenSession(activeSession.value)
    ? highlightSegments(
        draft.value,
        displayValues.value,
        (raw, name, index) => formAt(tokenForms, name, index) ?? restoreValuesWithCase(raw, dialogTokenLookup),
        markSpans.value,
        isAutoToken,
      )
    : [];
});
/** Прокрутка поля: подложка едет вместе с текстом. */
const marksScroll = ref({ left: 0, top: 0 });
/**
 * Ширина полосы прокрутки поля: у подложки своей полосы нет, и без этого
 * запаса текст в ней переносится позже, чем в поле.
 */
const marksGutter = ref(0);

/** Поле прокрутилось: подложку ставим на место. */
function onComposerScroll(): void {
  syncMarksScroll();
}

/** Запомнить, сколько места съедает полоса прокрутки поля. */
function measureMarksGutter(): void {
  const el = composerEl.value;
  if (!el) return;
  const gutter = Math.max(0, el.offsetWidth - el.clientWidth);
  if (gutter !== marksGutter.value) marksGutter.value = gutter;
}

/* ── Тап по полю: токен ⇄ значение прямо в поле ввода ─────────────────── */

/**
 * Что нашли под пальцем в поле ввода.
 *
 * На телефоне тап не создаёт выделения, поэтому плашка выделения молчит.
 * Ткнул в ⟦имя⟧ или в сумму — над самим словом появляется облачко со второй
 * стороной (токен или исходное значение) и крестиком справа от него.
 */
const fieldPick = ref<FieldPick | null>(null);
/** Номер попытки: пока справочник дочитывался, каретка уже ушла. */
let fieldPickSeq = 0;
/** Облачко: где его поставить. Считаем по месту слова, а не по полю целиком. */
const fieldPickAnchor = ref<{ left: number; top: number; below: boolean } | null>(null);
const fieldPickEl = ref<HTMLElement | null>(null);

/** Значение токена в его исходной форме — то, что было в тексте до замены. */
const fieldPickOriginal = computed(() => {
  const pick = fieldPick.value;
  if (!pick) return "";
  if (!pick.tokenized) return pick.value;
  return lookupForm(tokenForms, draft.value, pick.name, pick.start) ?? pick.value;
});

/** Ищем фрагмент по каретке в точке тапа. */
async function pickComposerFragment(): Promise<void> {
  const seq = ++fieldPickSeq;
  if (!isTokenSession(activeSession.value)) {
    fieldPick.value = null;
    fieldPickAnchor.value = null;
    return;
  }
  const el = composerEl.value;
  if (!el) {
    fieldPick.value = null;
    return;
  }
  if (tokenEntries.value.length === 0) {
    await ensureTokens();
    if (seq !== fieldPickSeq) return;
  }
  await nextTick();
  if (seq !== fieldPickSeq) return;
  const area = composerEl.value;
  if (!area) return;
  const start = area.selectionStart ?? 0;
  const end = area.selectionEnd ?? 0;
  if (end > start) {
    fieldPick.value = null;
    return;
  }
  const caret = draftOffsetForVisible(
    draft.value,
    start,
    displayValues.value,
    formLookup(tokenForms),
    dialogTokenLookup,
  );
  let pick = describeFieldPick(draft.value, caret, declinedEntries.value);
  if (!pick && caret > 0) {
    pick = describeFieldPick(draft.value, caret - 1, declinedEntries.value);
  }
  if (pick && !pick.tokenized && refusedOffers.value.includes(offerKey(pick.text))) {
    fieldPick.value = null;
    return;
  }
  fieldPick.value = pick;
}

/**
 * Поставить облачко над словом.
 *
 * Координаты слова берём замером зеркала (у textarea нет такой карты),
 * размеры облачка — по факту его отрисовки. Считаем от рамки поля ввода.
 */
async function placeFieldPick(): Promise<void> {
  const pick = fieldPick.value;
  if (!pick) {
    fieldPickAnchor.value = null;
    return;
  }
  await nextTick();
  const area = composerEl.value;
  const bubble = fieldPickEl.value;
  const box = area?.closest(".chat-panel__composer-box") as HTMLElement | null;
  if (!area || !bubble || !box) {
    fieldPickAnchor.value = null;
    return;
  }
  const visible = visibleOffsetForDraft(
    draft.value,
    pick.start,
    displayValues.value,
    formLookup(tokenForms),
    dialogTokenLookup,
  );
  const point = measureCaret(area, visible);
  if (!point) {
    fieldPickAnchor.value = null;
    return;
  }
  const areaRect = area.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();
  const baseLeft = areaRect.left - boxRect.left - box.clientLeft + area.clientLeft;
  const baseTop = areaRect.top - boxRect.top - box.clientTop + area.clientTop;
  const placement = placeBubble({
    wordLeft: baseLeft + point.left,
    wordTop: baseTop + point.top,
    lineHeight: point.lineHeight,
    bubbleWidth: bubble.offsetWidth,
    bubbleHeight: bubble.offsetHeight,
    boxWidth: box.clientWidth,
  });
  // На телефоне место под словом занимает клавиатура: список держим над полем.
  if (compact.value && placement.below) {
    fieldPickAnchor.value = { left: placement.left, top: 4, below: false };
    return;
  }
  fieldPickAnchor.value = placement;
}

function applyFieldPick(target: "token" | "value"): void {
  const pick = fieldPick.value;
  if (!pick) return;
  const form =
    target === "value"
      ? lookupForm(tokenForms, draft.value, pick.name, pick.start)
      : null;
  if (target === "token" && !pick.tokenized) {
    rememberForm(tokenForms, draft.value, pick.name, pick.start, pick.text);
    touchForms();
  }
  const result = replaceFieldPick(draft.value, pick, target, form);
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  if (!result.changed) return;
  draft.value = result.text;
  void nextTick(() => {
    syncComposerField();
    const area = composerEl.value;
    if (!area) return;
    const pos = toVisibleOffset(draft.value, result.caret);
    area.focus();
    area.setSelectionRange(pos, pos);
    void autoGrow();
  });
}

const fieldSpellings = computed(() => spellingsOf(fieldPick.value?.name ?? ""));

/** Поставить в это место другое написание той же записи. В поле остаётся оно, не канон. */
function applyFieldSpelling(spelling: string): void {
  const pick = fieldPick.value;
  const text = spelling.trim();
  if (!pick || !text) return;
  if (pick.tokenized) {
    rememberForm(tokenForms, draft.value, pick.name, pick.start, text);
    touchForms();
    fieldPick.value = null;
    fieldPickAnchor.value = null;
    syncComposerField();
    return;
  }
  draft.value = draft.value.slice(0, pick.start) + text + draft.value.slice(pick.end);
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  syncComposerField();
}

/**
 * Крестик: у токена — отмена токенизации (возвращаем значение),
 * у значения — просто закрыть облачко и больше не предлагать эту форму.
 */
function closeFieldPick(): void {
  const pick = fieldPick.value;
  if (pick && pick.tokenized && fieldPickOriginal.value.trim()) {
    applyFieldPick("value");
    return;
  }
  if (pick && !pick.tokenized) {
    const key = offerKey(pick.text);
    if (key && !refusedOffers.value.includes(key)) {
      refusedOffers.value = [...refusedOffers.value, key];
    }
  }
  fieldPick.value = null;
  fieldPickAnchor.value = null;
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

/** Показать в поле актуальное представление черновика (значения или токены). */
function syncComposerField(): void {
  const next = visibleText(draft.value, displayValues.value, formLookup(tokenForms), dialogTokenLookup);
  if (next !== composerField.value) composerField.value = next;
}

/** Смещение в видимом тексте поля → смещение в черновике (там всегда токены). */
function toDraftOffset(visible: string, offset: number): number {
  return toDraftCaret(visible, offset, displayValues.value, sessionEntries.value);
}

/** Смещение в черновике → смещение в видимом тексте поля. */
function toVisibleOffset(tokenText: string, offset: number): number {
  if (!displayValues.value) return offset;
  // Каретка по показанной форме, а не по канону справочника: канон длиннее
  // формы, и каретка уезжает на текст следующей строки.
  return visibleOffsetForDraft(tokenText, offset, true, formLookup(tokenForms), dialogTokenLookup);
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

/** Время сообщения: часы появления в чате. */
function messageClock(message: Message): string {
  return formatClock(message.createdAt);
}

/** Длительность ответа для сообщения ленты: «42 с» или пусто. */
function messageElapsed(index: number): string {
  const ms = answerElapsed(feed.value, index);
  return ms === null ? "" : formatDuration(ms, durationUnits.value);
}
/** Контейнер сообщений — для автоскролла. */
const messagesEl = ref<HTMLElement | null>(null);
/** Обёртка контента: её рост (картинки, шаги) возвращает нас к низу. */
const threadEl = ref<HTMLElement | null>(null);
let threadObserver: ResizeObserver | null = null;
let composerObserver: ResizeObserver | null = null;
let composerWidth = 0;
/** Поле ввода — чтобы вернуть фокус после отправки. */
/** Переход в справочник из панели защищённого режима. */
const emit = defineEmits<{ (e: "open-tokens"): void; (e: "open-about"): void }>();

const composerEl = ref<HTMLTextAreaElement | null>(null);
/** Контейнер композера: его ширина не зависит от раскладки кнопок. */
const composerBoxEl = ref<HTMLElement | null>(null);
/** Замеренная ширина боковых групп по раскладкам; null — ещё не мерили. */
const composerSideWidths = ref<Record<ComposerLayout, number> | null>(null);
/** Ключ набора кнопок — по нему сбрасываем кеш ширин боковых групп. */
const composerSideWidthsKey = ref("");
/** Ширина полосы прокрутки поля (стабильна при `scrollbar-gutter: stable`). */
const composerGutter = ref<number | null>(null);
/** Последний warn об обрезанном верхе — чтобы не спамить в консоль на каждый символ. */
const lastGrowWarn = ref(0);
/** Сколько строк занимает текст. Высота шагает ровно на одну строку за раз. */
const composerLines = ref(1);
/** Ширина поля на последнем замере: по ней видно, что переносы надо пересчитать. */
const composerMeasureWidth = ref(0);
/** line-height и padding последнего замера — чтобы ручная высота переводилась в строки. */
const composerLineHeight = ref(20);
const composerPad = ref(12);
/** Ручная высота поля ввода в пикселях; null — авторасчёт по строкам. */
const composerManualHeight = ref<number | null>(null);
/**
 * «Свернуть» не прячет поле: текст остаётся, видно одну строку, остальное в прокрутке.
 * Снимается ручкой или когда текста снова хватает на одну строку.
 */
const composerCollapsed = ref(false);
/** Границы ручного растяжения: одна строка и примерно 14 строк. */
const COMPOSER_MANUAL_MIN = 38;
const COMPOSER_MANUAL_MAX = 360;
/** С этой высоты у колонок появляются «Очистить» и «Свернуть». */
const COMPOSER_TOP_BUTTON_LINES = 4;
/**
 * «Свернуть» нужно только на предельной высоте: ниже четырёх строк в поле
 * и так видно всё. Правило Сергея 26.11.2026.
 */
const COMPOSER_COLLAPSE_LINES = 4;


/** Сколько строк видно сейчас, а не сколько их в тексте. */
const composerShownLines = computed(() => {
  if (composerCollapsed.value) return 1;
  if (composerManualHeight.value !== null) {
    const line = composerLineHeight.value > 0 ? composerLineHeight.value : 20;
    const content = Math.max(0, composerManualHeight.value - composerPad.value);
    return Math.max(1, Math.round(content / line));
  }
  return composerLines.value;
});
/** «Очистить» — верх левой колонки, с четырёх строк. */
const composerTall = computed(() => composerShownLines.value >= COMPOSER_TOP_BUTTON_LINES);
/** «Свернуть» — только с четырёх строк, то есть на предельной высоте поля. */
const composerCollapsible = computed(
  () => composerShownLines.value >= COMPOSER_COLLAPSE_LINES,
);

/**
 * Раскладка кнопок вокруг поля (правило Сергея 27.11.2026): одна и две строки —
 * кнопки в ряд, как в однострочном поле; с трёх строк — столбцы кнопок слева
 * и справа; с четырёх сверху добавляются «Очистить» и «Свернуть».
 */
const composerLayout = computed<ComposerLayout>(() =>
  layoutForLines(composerShownLines.value),
);
/** Шит истории диалогов (как в AiChatPanel). */
const historyOpen = ref(false);
/** Серверы Gena и серверные сессии: кнопка «＋» в шапке. */
const servers = ref<GenaServer[]>([]);
const serverDialog = ref(false);
const serverDialogBusy = ref(false);
const serverDialogError = ref("");
const serverChoice = ref("");
const serverSessions = ref<ServerSession[]>([]);
const serverNotice = ref("");
const mdSaved = ref(false);
/** Мини-меню у кнопки «Сохранить в md»: галочка «вместе с размышлениями». */
const mdMenuOpen = ref(false);
/** Размышления и вызовы инструментов в файл: каждый раз стартуем с «выкл». */
const mdWithThoughts = ref(false);
/** Само меню — нужно, чтобы при открытии подвинуть его внутрь экрана. */
const mdMenuEl = ref<HTMLElement | null>(null);
/** Что только что скопировали — для галочки «Скопировано». */
const copiedId = ref("");
/** Изображения, готовые к отправке (полный data-URL живёт только в памяти). */
const pendingImages = ref<PreparedImage[]>([]);
/** Локализованная ошибка подготовки вложения. */
const attachError = ref("");
/** Скрытый input[type=file] для кнопки-скрепки. */
const fileInput = ref<HTMLInputElement | null>(null);
/** Просмотр изображения на весь экран. */
const lightbox = ref("");
/** Просмотр текстового вложения: markdown, csv/tsv или обычный текст. */
const docViewer = ref<{ attachment: MessageAttachment; kind: ViewerKind; text: string } | null>(
  null,
);
const docViewerLoading = ref(false);
const docViewerError = ref("");
/** Документы, из которых уже извлечён текст (уходят в сообщении). */
const pendingDocs = ref<PreparedDocument[]>([]);
/** Ошибка чтения документа — отдельно от ошибок изображений. */
const fileError = ref("");
const MAX_IMAGES = 5;
const MAX_DOCUMENTS = 5;

/* ── Черновик и незавершённый ход ─────────────────────────────────────── */

function readText(key: string): string {
  return readStoredText(window.localStorage, key);
}

function writeText(key: string, value: string): void {
  writeStoredText(window.localStorage, key, value);
}

let draftTimer: ReturnType<typeof setTimeout> | null = null;

/** Черновик сохраняется с задержкой, чтобы не писать в localStorage на каждый символ. */
function saveDraftSoon(): void {
  if (draftTimer) clearTimeout(draftTimer);
  const key = draftKey(activeSessionId.value, activeProjectId.value);
  const value = draft.value;
  draftTimer = setTimeout(() => {
    writeText(key, value);
  }, 200);
}

/** Восстановить черновик диалога (или «нового» — свой на каждый проект). */
function restoreDraft(id: string | null): void {
  draft.value = readText(draftKey(id, activeProjectId.value));
  void autoGrow();
}

/** Записать черновик немедленно — перед закрытием вкладки/уходом со страницы. */
function flushDraft(): void {
  if (draftTimer) {
    clearTimeout(draftTimer);
    draftTimer = null;
  }
  writeText(draftKey(activeSessionId.value, activeProjectId.value), draft.value);
}

/** Уходим со страницы — забранная реплика возвращается в ленту, текст остаётся в поле. */
function restoreLiftOnHide(): void {
  if (lifted.value) lifted.value = null;
}

function readPending(): PendingTurn[] {
  return parsePending(readText(PENDING_KEY));
}

function writePending(list: PendingTurn[]): void {
  writeText(PENDING_KEY, JSON.stringify(list.slice(-MAX_PENDING)));
}

function rememberPendingTurn(turn: PendingTurn): void {
  writePending(rememberPending(readPending(), turn));
}

function forgetPendingTurn(sessionId: string, text: string): void {
  writePending(forgetPending(readPending(), sessionId, text));
}

/** Последний незавершённый ход этого диалога. */
function pendingTurnFor(sessionId: string): PendingTurn | null {
  return pendingFor(readPending(), sessionId);
}

/* ── Окно ввода на телефоне: по тапу, поверх чата ─────────────────────── */

const compact = ref(
  typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches,
);
const composerOpen = ref(!compact.value);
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
  ".chat-panel__token-pick",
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

function syncDockSpace(): void {
  watchOverhangPanels();
  const el = dockEl.value;
  // На телефоне док лежит поверх ленты в обоих состояниях: с вводом и без него.
  const floating = compact.value;
  const dockHeight = floating && el ? Math.round(el.getBoundingClientRect().height) : 0;
  const next = dockHeight + DOCK_CLEARANCE + dockOverhang();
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
/** Стандартные сообщения выбранного агента — нормализованы при чтении/сохранении. */
const quickReplies = computed(() => activeAgent.value?.settings.quickReplies ?? []);
/** «Стоп» в доке виден, только когда работает открытый диалог. */
const canStopHere = computed(() => busy.value);

function toggleQuick(): void {
  if (quickReplies.value.length === 0) return;
  quickOpen.value = !quickOpen.value;
  if (quickOpen.value) agentMenuOpen.value = false;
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
    mdMenuOpen.value = false;
  }
  // Облачко в ленте закрывает только тап мимо него: клик по самому токену
  // приходит со stopPropagation, а клик внутри облачка — по его кнопкам.
  if ((fieldPick.value || chatPick.value) && !target.closest(".chat-panel__pick")) {
    hideTokenPicks();
  }
}

function onQuickKey(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  quickOpen.value = false;
  agentMenuOpen.value = false;
  mdMenuOpen.value = false;
  if (fieldPick.value || chatPick.value) {
    event.preventDefault();
    hideTokenPicks();
  }
}

function toggleAgentMenu(): void {
  agentMenuOpen.value = !agentMenuOpen.value;
  if (agentMenuOpen.value) {
    quickOpen.value = false;
    mdMenuOpen.value = false;
  }
}

/** Кнопка «Сохранить в md» открывает мини-меню: галочка + «Сохранить». */
function toggleMdMenu(): void {
  mdMenuOpen.value = !mdMenuOpen.value;
  if (!mdMenuOpen.value) return;
  quickOpen.value = false;
  agentMenuOpen.value = false;
  // Каждый раз без размышлений: выбор не запоминаем.
  mdWithThoughts.value = false;
  void nextTick(clampMdMenu);
}

/**
 * Меню висит на `right: 0` от кнопки. На узком экране кнопка стоит не у правого
 * края — меню (240px) уезжает за границу слева/справа. Сдвигаем внутрь отступом.
 */
function clampMdMenu(): void {
  const el = mdMenuEl.value;
  if (!el) return;
  el.style.marginLeft = "0px";
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const dx = clampShiftX(r, vw, 8);
  el.style.marginLeft = `${dx}px`;
}

/** Агент сессии: следующие ответы и стандартные сообщения — от него. */
async function chooseAgent(id: string): Promise<void> {
  agentMenuOpen.value = false;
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
  // Пустой диалог без поля бесполезен на любой ширине.
  if (sessionsLoaded.value && !activeSessionId.value) composerOpen.value = true;
}

// Новый диалог (в том числе после закрытия последнего) — поле ввода сразу.
// Ждём загрузки диалогов: до неё «нет открытого» ничего не значит.
watch([activeSessionId, sessionsLoaded], ([id, loaded]) => {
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
  if (!compact.value) return;
  if (Date.now() < blurGuardUntil) return;
  const next = event.relatedTarget as Node | null;
  if (next && dockEl.value?.contains(next)) return;
  // В поле есть выделение — плашка над ним нужна, а сворачивание ввода её
  // прятало бы: человек выделил слово, тапнул мимо поля (в ленту), а действий
  // так и не увидел. Пока выделение живо, ввод не закрываем.
  if (selectionRange.value) return;
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active && dockEl.value?.contains(active)) return;
    // Облачко над подсветкой живёт вне дока: тап по нему — работа с токеном,
    // а не уход из чата. Пока облачко открыто, ввод не сворачиваем.
    if (active?.closest(".chat-panel__pick")) return;
    if (chatPick.value || fieldPick.value) return;
    if (selectionRange.value) return;
    closeComposer();
  }, 150);
}

/* ── Сеть и стабильность ──────────────────────────────────────────────── */

const online = ref(typeof navigator === "undefined" ? true : navigator.onLine);

function onOnline(): void {
  online.value = true;
  // Сеть вернулась — сразу пробуем подобрать ответ брошенного хода.
  const id = activeSessionId.value;
  if (id) void resumePending(id);
}

function onOffline(): void {
  online.value = false;
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (liveTurnCount() === 0) return;
  event.preventDefault();
  event.returnValue = "";
}

/** Реплика, готовая к отправке: текст + вложения (в памяти, до отправки). */
interface ComposerPayload {
  text: string;
  images: PreparedImage[];
  docs: PreparedDocument[];
  /**
   * Исходные формы токенов по порядку вхождений.
   * Только в памяти: в IndexedDB у очереди этого поля нет.
   */
  forms?: string[];
  /**
   * Приложенный контекст (другие диалоги и проекты). Только в памяти:
   * к реплике он добавляется при отправке и в историю не пишется.
   */
  context?: ContextChip[];
}

/** Реплика, ждущая ответа агента. */
interface QueuedMessage extends ComposerPayload {
  id: string;
  /** false — текст уже поправлен в истории, дублировать сообщение не нужно. */
  persist: boolean;
  /** Диалог, в который реплика была написана: очередь переживает переключение. */
  sessionId?: string;
  /** Когда реплику поставили в очередь — по этому времени восстанавливается порядок. */
  at: number;
}

/** Очередь при занятом агенте: можно отправить, изменить или убрать. */
const queue = ref<QueuedMessage[]>([]);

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

/** Саммари диалога по кнопке в списке истории: считает агент диалога. */
async function summarizeDialog(session: Session): Promise<void> {
  const agent = agents.value.find((item) => item.id === session.agentId) ?? activeAgent.value;
  if (!agent) {
    error.value = t("chat.error.chooseAgent");
    return;
  }
  try {
    showNotice(t("chat.ctx.summarizing"), 4000);
    const key = await getAgentKey(agent);
    const list = session.id === activeSessionId.value ? messages.value : await listMessages(session.id);
    const result = await summarizeSession(session, list, {
      agent,
      apiKey: key,
      peers: agents.value,
      openKey: getAgentKey,
    });
    await saveSessionSummary(session, {
      text: result.text,
      model: result.model,
      updatedAt: Date.now(),
      stale: false,
    });
    await loadSessions();
    showNotice(t("chat.ctx.summaryReady"), 4000);
  } catch (e) {
    error.value = describeError(e, t);
  }
}

/**
 * Отправка локального диалога на сервер: появляется на других устройствах.
 * В защищённом режиме текста на сервер не кладём — там только токены и
 * расшифровать их нечем.
 */
async function sendDialogToServer(session: Session): Promise<void> {
  if (isTokenSession(session)) {
    error.value = t("chat.ctx.serverTokenMode");
    return;
  }
  try {
    const servers = await listServers();
    if (servers.length === 0) {
      error.value = t("chat.ctx.noServer");
      return;
    }
    const server = servers[0];
    const client = await clientFor(server);
    const list = session.id === activeSessionId.value ? messages.value : await listMessages(session.id);
    // Диалога на сервере ещё не было — после отправки инициатор здесь мы.
    const wasLocal = !session.serverId;
    const remoteId = session.serverId || (await client.create(session.title, session.agentId ?? "")).id;
    await client.importSession(
      remoteId,
      {
        title: session.title,
        agentId: session.agentId,
        pinned: session.pinned,
        tags: session.tags,
        tokenMode: session.tokenMode,
        summary: session.summary
          ? { text: session.summary.text, model: session.summary.model, updatedAt: session.summary.updatedAt }
          : null,
      },
      list.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt,
        kind: message.kind,
      })),
    );
    await putSession({
      ...session,
      serverId: remoteId,
      serverRef: server.id,
      // Локальный диалог отправили на сервер — значит, инициатор здесь мы.
      ...(wasLocal ? { serverOwned: true } : {}),
    });
    await loadSessions();
    showNotice(t("chat.ctx.sentToServer"), 4000);
  } catch (e) {
    error.value = describeError(e, t);
  }
}

/* ── Очередь в IndexedDB: закрыл вкладку — реплики не пропали ──────────── */

const QUEUE_SAVE_DELAY = 150;
let queueSaveTimer: ReturnType<typeof setTimeout> | null = null;
/** Очередь прочитана из базы; до этого сохранённое не перезаписываем. */
let queueLoaded = false;
/** Сессии прочитаны — можно проверять, живы ли диалоги из очереди. */
let sessionsReady = false;

function scheduleQueueSave(): void {
  if (!queueLoaded) return;
  if (queueSaveTimer) clearTimeout(queueSaveTimer);
  queueSaveTimer = setTimeout(() => {
    queueSaveTimer = null;
    void saveQueue();
  }, QUEUE_SAVE_DELAY);
}

async function saveQueue(): Promise<void> {
  const now = Date.now();
  try {
    await replaceQueued(queue.value.map((item) => toPersisted(item, now)));
  } catch {
    // Хранилище недоступно или переполнено — очередь продолжает жить в памяти.
  }
}

/** Записать очередь немедленно — перед закрытием вкладки. */
function flushQueue(): void {
  if (queueSaveTimer) {
    clearTimeout(queueSaveTimer);
    queueSaveTimer = null;
  }
  void saveQueue();
}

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

/**
 * Отправить первую реплику восстановленной очереди — но только когда
 * известно, что её диалог ещё существует.
 */
function drainRestored(): void {
  if (!queueLoaded || !sessionsReady) return;
  if (queue.value.length > 0) void pumpQueue();
}

/** Поднять очередь из IndexedDB: текст, документы и порядок реплик. */
async function restoreQueue(): Promise<void> {
  let raw: unknown = [];
  try {
    raw = await listQueued();
  } catch {
    raw = [];
  }
  const { items, lostImages, skipped } = readQueued(raw);
  queueLoaded = true;
  if (items.length > 0) {
    queue.value = [...items.map(toQueuedMessage), ...queue.value];
    if (lostImages > 0) notice.value = t("chat.queue.imagesLost");
  }
  // Битые записи или потерянные картинки — привести стор в порядок.
  if (skipped > 0 || lostImages > 0) void saveQueue();
  drainRestored();
}

/** Диалог реплики удалён — в другой её не переносим. */
function pruneQueue(): void {
  if (sessions.value.length === 0) return;
  const alive = new Set(sessions.value.map((s) => s.id));
  const kept = queue.value.filter((item) => !item.sessionId || alive.has(item.sessionId));
  if (kept.length !== queue.value.length) queue.value = kept;
}

watch(queue, scheduleQueueSave, { deep: true });
watch(() => sessions.value.length, pruneQueue);
watch(
  sessionsLoaded,
  (loaded) => {
    if (!loaded) return;
    sessionsReady = true;
    pruneQueue();
    drainRestored();
  },
  { immediate: true },
);
/**
 * «Отправить сейчас» по диалогам: прерываем ход этого диалога и шлём реплику.
 * Ключ — id диалога, чтобы заявки из разных диалогов не перепутались.
 */
const immediate = ref<Record<string, QueuedMessage>>({});

/** Сколько ходов одновременно: больше — очередь ждёт, чтобы не забить сеть. */
const MAX_LIVE_TURNS = 3;
/** Диалоги, где отправка уже началась, но ход ещё не открыт. */
const dispatching = ref<string[]>([]);

/** Ход в диалоге идёт или вот-вот начнётся. */
function isBusySession(sessionId: string | null | undefined): boolean {
  return isSessionBusy(turns.value, dispatching.value, sessionId);
}

/** Сколько диалогов работает прямо сейчас. */
function liveTurnCount(): number {
  return liveSessionCount(turns.value, dispatching.value);
}

function markDispatching(sessionId: string, on: boolean): void {
  const has = dispatching.value.includes(sessionId);
  if (on && !has) dispatching.value = [...dispatching.value, sessionId];
  if (!on && has) dispatching.value = dispatching.value.filter((id) => id !== sessionId);
}

/** Отправить реплику из очереди в её диалог, не дожидаясь чужих ходов. */
function startQueued(item: QueuedMessage): void {
  const key = item.sessionId ?? activeSessionId.value ?? "";
  if (key) markDispatching(key, true);
  let sent = false;
  void dispatch(item, item.persist, item.sessionId)
    .then((ok) => {
      sent = ok;
      // Не ушло (нет ключа, лимит) — возвращаем в начало, чтобы не потерять.
      if (!ok) queue.value = [item, ...queue.value];
    })
    .catch((e) => {
      error.value = describeError(e, t);
    })
    .finally(() => {
      if (key) markDispatching(key, false);
      // Упавшую реплику сразу не переспрашиваем: иначе бесконечный круг
      // «взяли из очереди → не ушло → положили обратно».
      void pumpQueue(sent ? undefined : key);
    });
}

/**
 * Раздать очередь по диалогам: каждая сессия берёт свою первую реплику,
 * но не больше `MAX_LIVE_TURNS` одновременных ходов.
 */
async function pumpQueue(skipSessionId?: string): Promise<void> {
  for (;;) {
    const item = pickRunnable(queue.value, {
      isBusy: isBusySession,
      live: liveTurnCount(),
      limit: MAX_LIVE_TURNS,
      skipSessionId,
    });
    if (!item) return;
    // Диалог удалили, пока реплика ждала: в другой её не переносим.
    if (item.sessionId && !sessions.value.some((s) => s.id === item.sessionId)) {
      queue.value = queue.value.filter((q) => q.id !== item.id);
      error.value = t("chat.error.noSession");
      continue;
    }
    queue.value = queue.value.filter((q) => q.id !== item.id);
    startQueued(item);
  }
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
/**
 * Единый блок размышлений хода. Ключ — id ответа (`live` — текущий ход),
 * по умолчанию свёрнут; состояние живёт до перезагрузки.
 */
const thoughtOpen = ref<Record<string, boolean>>({});
const LIVE_KEY = "live";

/** Лента без облачков «Вызовы инструментов»: показываем мысли и ответы. */
const feed = computed<Message[]>(() =>
  withoutToolCalls(messages.value).filter((m) => m.id !== lifted.value?.message.id),
);

/**
 * Сколько сообщений держим в DOM.
 *
 * Длинный диалог (сотни сообщений и мыслей) на телефоне иначе держит весь DOM
 * и подвисает при скролле и стриме. Старое подгружается кнопкой «показать раньше»,
 * индекс остаётся сквозной по `feed` — от него зависят блоки размышлений и длительности.
 */
const feedLimit = ref(FEED_WINDOW);

const renderedFeed = computed(() => {
  const list = feed.value;
  const start = Math.max(0, list.length - feedLimit.value);
  return list.slice(start).map((message, i) => ({ message, index: start + i }));
});

/** Сколько сообщений скрыто над окном рендера. */
const hiddenCount = computed(() => Math.max(0, feed.value.length - feedLimit.value));

function showEarlier(): void {
  feedLimit.value += FEED_WINDOW;
}

// Переключились на другой диалог — окно снова последние сообщения.
watch(activeSessionId, () => {
  feedLimit.value = FEED_WINDOW;
});

/** Все мысли хода, который заканчивается ответом `index`. */
function turnThoughts(index: number): Message[] {
  return collectTurnThoughts(feed.value, index);
}

/** Склеенный текст всех мыслей этого хода. */
function turnThoughtText(index: number): string {
  return thoughtText(turnThoughts(index));
}

function thoughtExpanded(key: string): boolean {
  return thoughtOpen.value[key] === true;
}

/** Раскрыть/свернуть единый блок размышлений хода. */
function toggleThought(key: string): void {
  const next = { ...thoughtOpen.value };
  if (next[key]) delete next[key];
  else next[key] = true;
  thoughtOpen.value = next;
}

/**
 * Тап по самому блоку размышлений.
 *
 * Строка «Размышления · N» слева — основная цель, но на телефоне в неё легко
 * промахнуться, а раскрытый текст мысли закрывает под ней пол-экрана. Поэтому
 * блок целиком работает как переключатель: тап по строке, по левой линии или
 * по пустому месту тела сворачивает раскрытые размышления. Выделение текста
 * (перетаскиванием) не считается тапом — иначе нельзя было бы скопировать мысль.
 */
function onThoughtTap(event: MouseEvent, key: string): void {
  if (!thoughtExpanded(key)) return;
  const target = event.target as HTMLElement | null;
  // Ссылки и кнопки внутри мысли живут своей жизнью.
  if (target?.closest("a, button")) return;
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (selection && !selection.isCollapsed && selection.toString().trim()) return;
  // Свернули осознанно — не даём тапу дойти до полотна чата и открыть ввод.
  event.stopPropagation();
  toggleThought(key);
}

/** Мысли текущего (ещё не завершённого) хода — тоже одним блоком. */
const liveThoughts = computed<Message[]>(() => collectTrailingThoughts(feed.value));
const liveThoughtText = computed(() => thoughtText(liveThoughts.value));

/** Подпись роли: имя агента, а у прямого LLM — «модель (LLM)». */
function roleLabel(message: Message): string {
  if (message.role !== "assistant") return t(`chat.role.${message.role}` as never);
  const agent =
    agents.value.find((a) => a.id === (message.responderId || activeSession.value?.agentId)) ??
    activeAgent.value;
  if (!agent) return t("chat.agent");
  if ((agent.protocol ?? "http_json") === "openai") {
    const config = (agent.config ?? {}) as { model?: string };
    const model =
      config.model?.trim() ||
      agent.settings.llmModel?.trim() ||
      agent.name?.trim() ||
      t("chat.agent");
    return `${model} (LLM)`;
  }
  return agent.name?.trim() || t("chat.agent");
}

/** Подпись ассистента для текущего (ещё не записанного) ответа. */
function agentRoleLabel(): string {
  return roleLabel({ role: "assistant" } as Message);
}

/**
 * Все диалоги: по ним строятся вкладки. Фильтр по агенту и поиск живут
 * в HistorySheet — список там один и тот же, без деления по агенту
 * (решение Сергея, 22.11.2026).
 */
const allSessions = computed<Session[]>(() => sessions.value);

/** Индикаторы хода показываем только в том диалоге, где идёт ответ. */
const liveStreaming = computed(() => activeTurn.value?.streaming ?? "");
const liveTyping = computed(() => activeTurn.value?.typing === true);

/** Полоска недавних диалогов: порядок вкладок и закрытые живут в useSessionTabs. */
const {
  tabs: recentTabs,
  remember: rememberTab,
  forget: forgetTab,
} = useSessionTabs(allSessions, activeSessionId);

/** Сессии, где агент сейчас отвечает или ждёт своей очереди. */
const busySessionIds = computed<Set<string>>(() => {
  const ids = new Set<string>(Object.keys(turns.value));
  for (const id of dispatching.value) ids.add(id);
  for (const item of queue.value) {
    if (item.sessionId) ids.add(item.sessionId);
  }
  return ids;
});

/** Очередь открытого диалога: у каждой сессии своя, чужие ждут у себя. */
const sessionQueue = computed(() =>
  queue.value.filter((q) => !q.sessionId || q.sessionId === activeSessionId.value),
);

/** Пользователь у нижней границы диалога — новые сообщения можно подтягивать. */
const stickBottom = ref(true);

function nearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48;
}

/* ── Стрелки прокрутки: видны везде, где есть куда листать ────────────── */

/** Есть ли куда листать вверх/вниз — иначе шеврон бесполезен. */
const canJumpTop = ref(false);
const canJumpEnd = ref(false);
/** Шевроны нужны на любом экране: показываем, когда есть куда прокрутить. */
const jumpVisible = computed(() => canJumpTop.value || canJumpEnd.value);

function updateJumpHints(): void {
  const el = messagesEl.value;
  if (!el) {
    canJumpTop.value = false;
    canJumpEnd.value = false;
    return;
  }
  canJumpTop.value = el.scrollTop > 8;
  canJumpEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight > 8;
}

function jumpToTop(): void {
  const el = messagesEl.value;
  if (!el) return;
  // Наверх ушли осознанно: новые сообщения больше не тянут читателя вниз.
  stickBottom.value = false;
  el.scrollTop = 0;
  updateJumpHints();
}

async function jumpToEnd(): Promise<void> {
  await scrollToBottom(true);
  updateJumpHints();
}

// Лента меняется (новые сообщения, стрим, «показать раньше») — пересчитываем
// доступные направления, даже если читатель не у нижней границы.
watch(
  () => renderedFeed.value.length + hiddenCount.value + (liveStreaming.value ? 1 : 0),
  () => {
    void nextTick(updateJumpHints);
  },
  { flush: "post" },
);

function onMessagesScroll(): void {
  const el = messagesEl.value;
  if (!el) return;
  stickBottom.value = nearBottom(el);
  updateJumpHints();
  scheduleChatPickPlace();
}

/** Полное название диалога для модалки (обрезанный заголовок не прочитать). */
const titleShown = ref("");
/** До какого времени гасим click после долгого тапа. */
let pressGuardUntil = 0;

function showTitle(title: string): void {
  titleShown.value = title || t("chat.newDialog");
  pressGuardUntil = Date.now() + 700;
}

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

const activeSession = computed<Session | undefined>(() =>
  sessions.value.find((s) => s.id === activeSessionId.value),
);

watch(
  () => isTokenSession(activeSession.value),
  (on) => {
    if (on) return;
    clearSelection();
    finishOccurrences();
    fieldPick.value = null;
    fieldPickAnchor.value = null;
    clearFeedSelection();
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
    agents.value.length > 0 &&
    (draft.value.trim().length > 0 ||
      pendingImages.value.length > 0 ||
      pendingDocs.value.length > 0),
);

/** Композер активен, как только есть хотя бы один агент. */
const composerDisabled = computed(() => agents.value.length === 0);

/** Вложения — только если транспорт объявил `media` (сейчас Pico WS). */
const supportsImages = computed(() => capabilitiesOf(activeAgent.value).media);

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

async function scrollToBottom(force = false): Promise<void> {
  if (force) stickBottom.value = true;
  await nextTick();
  const el = messagesEl.value;
  if (!el || !stickBottom.value) return;
  el.scrollTop = el.scrollHeight;
  stickBottom.value = true;
  updateJumpHints();
}

/**
 * Догнать низ после смены раскладки: клавиатура, шрифты, картинки,
 * раскрытые шаги, стрим. Планировщик — не чаще одного прохода за кадр,
 * чтобы поток сообщений не запускал десятки циклов за секунду.
 */
let settleQueued = false;

function settleToBottom(): void {
  if (settleQueued) return;
  settleQueued = true;
  window.setTimeout(() => {
    settleQueued = false;
    const el = messagesEl.value;
    if (!el || !stickBottom.value) return;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => {
      const next = messagesEl.value;
      if (next && stickBottom.value) next.scrollTop = next.scrollHeight;
      updateJumpHints();
    });
  }, 16);
}

// Появление сообщений и стрим подтягиваем только если читатель у нижней границы.
watch([messages, liveStreaming, liveTyping], () => settleToBottom(), { flush: "post" });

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
/**
 * Скрытое зеркало поля ввода.
 *
 * Раньше высоту мерили на самом поле: на миг ставили height: 0, читали
 * scrollHeight и возвращали высоту. При наборе у конца строки это видно как
 * мерцание. Зеркало живёт вне раскладки, поэтому видимое поле не меняется
 * вовсе — высота ставится один раз, уже посчитанной.
 */
let composerMirror: HTMLTextAreaElement | null = null;

/** Свойства, от которых зависит перенос строк и высота строки. */
const MIRROR_STYLE_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "lineHeight",
  "textIndent",
  "whiteSpace",
  "overflowWrap",
  "wordBreak",
  "boxSizing",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

function composerMirrorEl(): HTMLTextAreaElement {
  if (composerMirror?.isConnected) return composerMirror;
  const mirror = document.createElement("textarea");
  mirror.setAttribute("aria-hidden", "true");
  mirror.tabIndex = -1;
  mirror.readOnly = true;
  const box = mirror.style;
  box.position = "fixed";
  box.top = "-10000px";
  box.left = "-10000px";
  box.zIndex = "-1";
  box.visibility = "hidden";
  box.pointerEvents = "none";
  box.minHeight = "0";
  box.height = "0";
  box.overflow = "hidden";
  box.resize = "none";
  box.background = "transparent";
  box.color = "transparent";
  document.body.appendChild(mirror);
  composerMirror = mirror;
  return mirror;
}

/** Высота текста без padding — замер по зеркалу той же ширины. */
function measureComposerContent(
  el: HTMLTextAreaElement,
  width: number,
  padding: number,
): number {
  const mirror = composerMirrorEl();
  const live = window.getComputedStyle(el) as unknown as Record<string, string>;
  const copy = mirror.style as unknown as Record<string, string>;
  for (const key of MIRROR_STYLE_KEYS) {
    const value = live[key];
    if (value !== undefined) copy[key] = value;
  }
  mirror.style.height = "0px";
  mirror.style.width = Math.max(1, width || el.offsetWidth || 1) + "px";
  mirror.value = el.value;
  return Math.max(0, mirror.scrollHeight - padding);
}

/**
 * Ширина боковых групп кнопок для каждой раскладки.
 *
 * Кнопки имеют фиксированный размер в px и не зависят от ширины окна, поэтому
 * замер достаточно сделать один раз. На время замера контейнеру временно
 * присваивается класс каждой раскладки — на ширине контейнера это не отражается
 * (в отличие от поля), и цикл пересчётов не возникает.
 */
function measureComposerSideWidths(): Record<ComposerLayout, number> | null {
  const box = composerBoxEl.value;
  if (!box) return null;
  const lead = box.querySelector<HTMLElement>(".chat-panel__composer-lead");
  const actions = box.querySelector<HTMLElement>(".chat-panel__composer-actions");
  if (!lead || !actions) return null;
  const classes = ["is-buttons-row", "is-buttons-column"];
  const widths = {} as Record<ComposerLayout, number>;
  for (const layout of COMPOSER_LAYOUTS) {
    box.classList.remove(...classes);
    box.classList.add(`is-buttons-${layout}`);
    widths[layout] = lead.offsetWidth + actions.offsetWidth;
  }
  box.classList.remove(...classes);
  box.classList.add(`is-buttons-${composerLayout.value}`);
  composerSideWidths.value = widths;
  return widths;
}

async function autoGrow(): Promise<void> {  await nextTick();
  const el = composerEl.value;
  if (!el) return;
  // Замер на мгновение схлопывает поле. Без флага событие select видело пустое
  // выделение и тут же закрывало плашку добавления токена.
  measuringComposer = true;
  const selectionStart = el.selectionStart;
  const selectionEnd = el.selectionEnd;
  const style = window.getComputedStyle(el);
  const padding =
    (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  // "normal" в computed style — считаем от размера шрифта (line-height 1.4 в CSS).
  const lineHeight =
    parseFloat(style.lineHeight) || Math.round((parseFloat(style.fontSize) || 14.4) * 1.4);
  // Ширину поля для замера берём из стабильной ширины контейнера, а не из
  // текущей ширины самого поля: раскладка (и ширина поля) зависит от числа
  // строк, поэтому замер по текущей ширине зацикливался (см. resolveComposerLayout).
  const box = composerBoxEl.value;
  const boxStyle = box ? window.getComputedStyle(box) : null;
  const boxContentWidth = box
    ? box.clientWidth -
      (parseFloat(boxStyle!.paddingLeft) || 0) -
      (parseFloat(boxStyle!.paddingRight) || 0)
    : 0;
  // Набор кнопок мог измениться (микрофон/молния появились, send↔stop 36↔30 px) —
  // сбрасываем кеш ширин боковых групп по сигнатуре.
  const buttonsKey = composerButtonsSignature({
    dictation: dictationAvailable.value,
    quick: quickReplies.value.length > 0,
    sending: busy.value,
    tall: composerTall.value,
    collapsible: composerCollapsible.value,
  });
  if (buttonsKey !== composerSideWidthsKey.value) {
    composerSideWidthsKey.value = buttonsKey;
    composerSideWidths.value = null;
  }
  const sideWidth =
    composerSideWidths.value ??
    measureComposerSideWidths() ?? { row: 0, pair: 0, column: 0 };
  // Полоса прокрутки сужает контентную ширину поля — вычитаем её из ширины
  // замера. При scrollbar-gutter: stable резерв постоянен на любой высоте.
  if (composerGutter.value === null) {
    composerGutter.value = Math.max(0, el.offsetWidth - el.clientWidth);
  }

  let lines: number;
  if (composerCollapsed.value) {
    lines = 1;
  } else if (composerManualHeight.value !== null) {
    // Ручная высота: строки считаем от самой высоты, как composerShownLines.
    const content = Math.max(0, composerManualHeight.value - padding);
    lines = Math.max(1, Math.round(content / (lineHeight > 0 ? lineHeight : 20)));
  } else {
    lines = resolveComposerLayout(
      {
        boxContentWidth,
        gaps: COMPOSER_SIDE_GAPS,
        sideWidth,
        lineHeight,
        gutter: composerGutter.value ?? 0,
      },
      (fieldWidth) => measureComposerContent(el, fieldWidth, padding),
    ).lines;
  }

  // Текст снова в одну строку — свёрнутое состояние больше не нужно.
  if (composerCollapsed.value && lines <= 1) composerCollapsed.value = false;
  composerLines.value = lines;
  composerLineHeight.value = lineHeight;
  composerPad.value = padding;
  composerMeasureWidth.value = boxContentWidth;
  const shown = composerShownLines.value;
  const height =
    !composerCollapsed.value && composerManualHeight.value !== null
      ? composerManualHeight.value
      : composerFieldHeight(shown, lineHeight, padding);
  const nextHeight = height + "px";
  if (el.style.height !== nextHeight) el.style.height = nextHeight;
  if (import.meta.env.DEV && el.scrollHeight > el.clientHeight + 1) {
    const now = performance.now();
    if (now - lastGrowWarn.value > 500) {
      lastGrowWarn.value = now;
      console.warn("[composer] height < scrollHeight", {
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        lines,
        layout: composerLayout.value,
        gutter: composerGutter.value,
      });
    }
  }
  if (document.activeElement === el && selectionStart !== null && selectionEnd !== null) {
    try {
      el.setSelectionRange(selectionStart, selectionEnd);
    } catch {
      // Поле уже не в фокусе — ничего страшного.
    }
  }
  measuringComposer = false;
  // Поле стало ниже — подложка подсветки едет за текстом. Прокрутка при этом
  // остаётся прежней, и подсветка «отставала» от текста: пересчитываем её.
  syncMarksScroll();
}

/** Прокрутка поля → смещение подложки подсветки (и запас под полосу). */
function syncMarksScroll(): void {
  const el = composerEl.value;
  marksScroll.value = { left: el?.scrollLeft ?? 0, top: el?.scrollTop ?? 0 };
  measureMarksGutter();
}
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
watch(chatPick, () => void placeChatPick(), { flush: "post" });
watch([displayValues, composerTall, composerCollapsed], () => {
  if (fieldPick.value) void placeFieldPick();
}, { flush: "post" });

/** Выставить ручную высоту поля и запомнить её: авто-рост её не перебьёт. */
function setComposerManualHeight(px: number): void {
  composerCollapsed.value = false;
  const value = Math.min(COMPOSER_MANUAL_MAX, Math.max(COMPOSER_MANUAL_MIN, px));
  composerManualHeight.value = Math.round(value);
  const el = composerEl.value;
  if (el) el.style.height = `${composerManualHeight.value}px`;
  void autoGrow();
}

/**
 * Тянем за ручку на верхней границе поля: вверх — поле выше, вниз — ниже.
 * Тач и мышь одинаково, через pointer events.
 */
function onComposerGripDown(event: PointerEvent): void {
  const el = composerEl.value;
  if (!el) return;
  event.preventDefault();
  const startY = event.clientY;
  const startHeight = el.getBoundingClientRect().height;
  const grip = event.currentTarget as HTMLElement | null;
  try {
    grip?.setPointerCapture?.(event.pointerId);
  } catch {
    // Старый WebView без захвата указателя: хватит слушателей на window.
  }
  // Ручка сверху: движение вверх (clientY меньше стартового) увеличивает поле.
  const move = (e: PointerEvent) => setComposerManualHeight(startHeight + (startY - e.clientY));
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

/** Двойной клик по ручке возвращает авторасчёт по строкам. */
function resetComposerHeight(): void {
  composerManualHeight.value = null;
  composerCollapsed.value = false;
  void autoGrow();
}

/**
 * Экранная клавиатура: телефон или планшет (узкий экран либо палец вместо мыши).
 * Нужна, чтобы не возвращать фокус в поле там, где это поднимает клавиатуру.
 */
function usesOnScreenKeyboard(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return compact.value || window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

/** «Свернуть»: поле остаётся, высота становится в одну строку. */
function collapseComposer(): void {
  composerManualHeight.value = null;
  composerCollapsed.value = true;
  fieldPick.value = null;
  fieldPickAnchor.value = null;
  void autoGrow();
  // «Свернуть» уменьшает поле, а не приглашает печатать: на телефоне фокус
  // в поле поднял бы клавиатуру поверх только что сжатого поля.
  if (!usesOnScreenKeyboard()) void nextTick(() => composerEl.value?.focus());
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

function newSession(): void {
  pendingSessionTokenIds.value = [];
  if (!agentId.value && agents.value.length > 0) {
    agentId.value = agents.value[0].id;
  }
  if (!agentId.value) return;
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
  // Активный проект следует за открытым диалогом: шапка и «+» показывают,
  // где мы находимся, а диалог без проекта честно переключает на «Без проекта».
  if (target) setActiveProject(target.projectId ?? null);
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

/** Диалоги, по которым уже идёт догон, — чтобы не отправить дважды. */
const resuming = new Set<string>();

/** Окно одного пассивного подключения. */
const RESUME_LISTEN_MS = 8_000;
/** Пока сервер подаёт признаки жизни, ждём ответ до этого предела. */
const RESUME_LISTEN_MAX_MS = 3 * 60_000;

/** Итог одного окна прослушивания сессии. */
type ListenOutcome = "answered" | "alive" | "silent";

/**
 * Послушать сессию без отправки.
 *
 * Сервер Pico вещает кадры всем соединениям сессии (`broadcastToSession`),
 * поэтому после закрытия приложения ответ идущего хода можно подобрать,
 * не дублируя реплику в контексте агента.
 */
async function listenTurn(
  session: Session,
  agent: Agent,
  history: Message[],
  windowMs: number,
  since?: number,
  passive = false,
): Promise<ListenOutcome> {
  const key = await getAgentKey(agent);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), windowMs);
  let heard = false;
  /** Сервер ответил на `turn.resume`: знаем, идёт ли ход на самом деле. */
  const resumeState: { value: { active: boolean; frames: number } | null } = { value: null };
  const shown = () => session.id === activeSessionId.value;
  try {
    const response = await listenToAgent(agent, key, {
      sessionId: session.id,
      history,
      signal: controller.signal,
      since,
      events: {
        onTyping: (on) => {
          heard = true;
          patchTurn(session.id, { typing: on });
        },
        onDelta: (_id, chunk) => {
          heard = true;
          appendStream(session.id, chunk);
        },
        onMessage: async (m) => {
          heard = true;
          await appendMessage(
            session.id,
            "assistant",
            storedContent(m.content, session),
            m.kind,
            undefined,
            undefined,
            m.id,
            agent.id,
          );
        },
        onUpdate: () => {
          heard = true;
        },
        onDelete: async (id) => {
          heard = true;
          await removeMessageByServerId(session.id, id);
        },
        onNotice: (text) => {
          heard = true;
          if (shown()) showNotice(text);
        },
        onLinkState: (state) => {
          // Догон после перезагрузки — не тот случай, когда нужна плашка:
          // «Связь восстановлена» здесь всплывала бы второй раз поверх хода.
          if (!shown() || passive) return;
          if (state === "restored") {
            showNotice(t("chat.link.restored"), 4_000);
          } else {
            showNotice(t("chat.link.reconnecting"), 30_000);
          }
        },
        onTurnState: (state) => {
          resumeState.value = state;
          if (state.active || state.frames > 0) heard = true;
        },
      },
    });
    const incoming = await collectIncoming(agent, key, response.attachments ?? []);
    // Догоняем ход, начатый до перезапуска: длительность считаем от последней реплики.
    const requestAt = [...history].reverse().find((m) => m.role === "user")?.createdAt;
    const reply = await appendMessage(
      session.id,
      "assistant",
      storedContent(response.reply, session),
      undefined,
      incoming,
      requestAt ? Date.now() - requestAt : undefined,
      response.serverId,
      agent.id,
      response.model,
      response.usage,
    );
    // Ход на сервере всё-таки состоялся — засчитываем вызов.
    await recordCall(agent.id);
    await refreshUsage();
    if (autoSpeak.value && response.reply.trim() && shown()) {
      speak(reply.id, spokenContent(response.reply, reply.id));
    }
    return "answered";
  } catch (e) {
    // Сервер ответил `turn.resume`: ход не идёт и ответа в буфере нет —
    // реплику надо повторить, даже если там были одни мысли.
    if ((e as { code?: string }).code === "no_active_turn") return "silent";
    if (resumeState.value && !resumeState.value.active) return "silent";
    return heard ? "alive" : "silent";
  } finally {
    clearTimeout(timer);
    patchTurn(session.id, { typing: false, streaming: "" });
  }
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
  if (isBusySession(sessionId) || resuming.has(sessionId)) return;
  const pending = pendingTurnFor(sessionId);
  if (!pending || !isPendingFresh(pending, Date.now())) return;
  const session = sessions.value.find((s) => s.id === sessionId);
  const agent = session && agents.value.find((a) => a.id === session.agentId);
  if (!session || !agent?.sealedKey) return;
  const list = await listMessages(sessionId);
  // Ответ уже в истории — догонять нечего.
  if (hasAnswerSince(list, pending.at)) {
    forgetPendingTurn(sessionId, pending.text);
    return;
  }
  // Реплику повторять можно только если её текст нашёлся в истории: иначе
  // это дубль в контексте модели. Но послушать сессию можно и без повтора.
  const canResend = shouldResume(list, pending, Date.now());
  resuming.add(sessionId);
  openTurn(sessionId);
  patchTurn(sessionId, { startedAt: pending.at });
  if (sessionId === activeSessionId.value) notice.value = t("chat.resumeTurn");
  const history = historyForAgent(
    list.filter((m) => m.role !== "system" && (m.kind === undefined || m.kind === "text")),
  );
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
    resuming.delete(sessionId);
  }
  if (answered) {
    forgetPendingTurn(sessionId, pending.text);
    return;
  }
  // Ход жив, но ещё думает — повторно не отправляем, догоним в следующий раз.
  if (alive) return;
  // Текст реплики в истории не нашёлся — повтор дал бы дубль в контексте.
  if (!canResend) return;
  await exchange(session, agent, forAgent(pending.text, { agent, sessionId: session.id }), [], history);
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
  if (activeSession.value?.agentId === id) return;
  if (!sessionsLoaded.value) return;
  await openLastSession(id);
});

// Диалоги прочитались позже, чем выбрался агент — иначе лента остаётся пустой.
watch(sessionsLoaded, (loaded) => {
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
  const text = draft.value.trim();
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
  pendingImages.value = [];
  pendingDocs.value = [];
  // Чипы уходят вместе с репликой: в историю они не пишутся.
  const context = contextChips.value;
  contextChips.value = [];
  contextStates.value = {};
  attachError.value = "";
  fileError.value = "";
  // Черновик ушёл в отправку — сохранённую копию убираем, ввод на телефоне прячем.
  writeText(draftKey(activeSessionId.value), "");
  closeComposer();
  void autoGrow();
  return { text, images, docs, forms, context };
}

/** Заголовок нового диалога — первая строка реплики. */
function sessionTitle(text: string): string {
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
  const created = await createSession(agent.id, sessionTitle(text), activeProjectId.value ?? undefined);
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
 * Поставить реплику в очередь. Диалог фиксируется в момент постановки:
 * у реплики из «Нового диалога» он создаётся сразу, чтобы позже она
 * не ушла в тот диалог, который окажется открытым.
 */
async function enqueue(
  payload: ComposerPayload,
  persist = true,
  targetSessionId?: string,
): Promise<void> {
  const sessionId =
    targetSessionId ?? activeSessionId.value ?? (await startSession(payload.text));
  // Очередь лежит в IndexedDB: в защищённом режиме текст кладём токенами.
  const target = sessions.value.find((s) => s.id === sessionId);
  const text = storedContent(payload.text, target);
  queue.value = [
    ...queue.value,
    { id: newId("q"), persist, sessionId, at: Date.now(), ...payload, text },
  ];
}

/**
 * Клавиши композера: Shift+Enter / Ctrl+Enter / Cmd+Enter — отправить,
 * простой Enter — перенос строки (решение Сергея, 20.11.2026).
 */
function onComposerKey(event: KeyboardEvent): void {
  if (event.key === "Escape" && tokenTrigger.value) {
    event.preventDefault();
    tokenTrigger.value = null;
    return;
  }
  // Enter — перенос строки. После него выделение в поле сдвигается, и плашка
  // должна пересчитаться на новом месте, а не остаться на прежнем.
  if (event.key === "Enter" && !isSendKey(event)) onComposerSelectSoon();
  if (!isSendKey(event)) return;
  event.preventDefault();
  void send();
}

async function send(): Promise<void> {
  error.value = "";
  notice.value = "";
  // Без выбранного агента реплику отправлять некуда — поле не очищаем.
  if (!activeAgent.value) {
    error.value = t("chat.error.chooseAgent");
    return;
  }
  const session = activeSession.value;
  // Первая отправка в токеновом диалоге — обязательное подтверждение.
  // Дальше диалог помнит, что агенту уходят только токены.
  // Новый диалог тоже: режим уже включён намерением, подтверждение спрашиваем до отправки.
  if ((session ? isTokenSession(session) : isTokenSession(null)) && !session?.tokenSendAck) {
    pendingTokenSend.value = true;
    return;
  }
  await sendNow();
}

async function sendNow(): Promise<void> {
  const payload = takeComposer();
  if (!payload) return;
  // Реплика, забранная в поле ввода: её заменит новое сообщение.
  const replace =
    lifted.value && lifted.value.message.sessionId === activeSessionId.value
      ? lifted.value.message
      : undefined;
  // В этом диалоге уже идёт ход или одновременно работают все слоты —
  // реплика ждёт в очереди своего диалога. Чужой ход ей не помеха.
  const targetId = activeSessionId.value;
  if ((targetId && isBusySession(targetId)) || liveTurnCount() >= MAX_LIVE_TURNS) {
    await dropLifted();
    await enqueue(payload);
    return;
  }
  try {
    const sent = await dispatch(payload, true, undefined, replace);
    // Не ушло (нет ключа, лимит) — текст возвращаем в поле, реплика ждёт отмены.
    if (!sent && replace) showTokenText(replace.content, keptForms(replace.id));
  } catch (e) {
    error.value = describeError(e, t);
  }
}

/**
 * Отправить реплику: при необходимости создать сессию, показать сообщение
 * в истории и сходить к агенту. `persist=false` — текст уже в истории,
 * дублировать его не нужно. `replace` — сообщение, забранное в поле ввода:
 * оно уходит из истории, вместо него остаётся новое.
 */
async function dispatch(
  payload: ComposerPayload,
  persist: boolean,
  sessionId?: string,
  replace?: Message,
): Promise<boolean> {
  let text = payload.text;
  // Диалог выбираем строго: у реплики из очереди он свой, и если его уже нет —
  // в чужой открытый диалог реплика не переезжает. Открытый диалог не переключаем.
  let session =
    sessionId === undefined
      ? activeSession.value
      : sessions.value.find((s) => s.id === sessionId);
  const targetAgentId = session?.agentId || agentId.value;
  const agent = agents.value.find((a) => a.id === targetAgentId);
  if (!agent) {
    error.value = t("chat.error.chooseAgent");
    return false;
  }
  if (!agent.sealedKey) {
    error.value = t("chat.error.noKey");
    return false;
  }
  // Справочник подстановок должен быть прочитан: иначе нельзя гарантировать,
  // что настоящие значения не уйдут агенту. Не прочитан — не отправляем.
  if (!tokensReady()) {
    await loadTokens().catch(() => undefined);
    if (!tokensReady()) {
      error.value = t("chat.tokenGuard");
      return false;
    }
  }
  if (!(await withinLimit(agent))) return false;

  // M7: всё, что детектор видит в реплике, уходит токенами. Делаем это до
  // создания диалога — иначе сумма попадёт ещё и в заголовок.
  if (isTokenSession(session)) {
    const fixed = await fixOutgoing(text, session ?? null, privacySendTypes.value);
    if (!fixed.ok) return false;
    text = fixed.text;
  }

  if (!session) {
    if (sessionId !== undefined) {
      error.value = t("chat.error.noSession");
      return false;
    }
    const title = sessionTitle(text);
    session = await createSession(agent.id, title, activeProjectId.value ?? undefined);
    // Намерение защищённого режима переносим в запись до первой записи истории.
    await claimPendingTokens(session.id);
    await applyPendingTokenMode(session.id, agent);
    // Подтверждение отправки, данное на экране нового диалога, тоже переносим.
    if (pendingTokenSendAck) {
      await ackTokenSend(session.id);
      pendingTokenSendAck = false;
    }
    // Экран «Нового диалога» остаётся тем же — просто открываем созданную запись.
    if (activeSessionId.value === null) {
      await loadMessages(session.id);
    }
  }
  const attachments: MessageAttachment[] = [
    ...payload.images.map((img) => ({
      kind: "image" as const,
      thumb: img.thumb,
      width: img.width,
      height: img.height,
    })),
    ...payload.docs.map((doc) => ({
      kind: "file" as const,
      name: doc.name,
      bytes: doc.bytes,
    })),
  ];
  // Контекст из других диалогов собираем до подстановки токенов: саммари
  // считает тот же агент, а в защищённом режиме контекст тоже идёт токенами.
  let contextParts: Awaited<ReturnType<typeof resolveContext>>["parts"] = [];
  if (payload.context && payload.context.length > 0) {
    const contextKey = await getAgentKey(agent);
    const resolved = await resolveContext(payload.context, {
      agent,
      apiKey: contextKey,
      peers: agents.value,
      openKey: getAgentKey,
      onState: (key, state) => {
        contextStates.value = {
        ...contextStates.value,
        [key]: state === "done" ? undefined : state,
      };
      },
    });
    contextParts = resolved.parts;
    if (resolved.errors.length > 0) {
      const first = resolved.errors[0];
      showNotice(t("chat.ctx.errorChip", { name: first.title }), 6000);
    }
  }
  const textWithContext = withContext(text, contextParts);
  // Агент получает только токены, настоящие значения остаются на устройстве.
  // Полный текст документов тоже уходит агенту — через ту же подстановку.
  const outgoing = documentsToMessage(
    forAgent(textWithContext, { agent, sessionId: session.id }),
    payload.docs.map((doc) => ({ ...doc, text: forAgent(doc.text, { agent, sessionId: session.id }) })),
  );
  if (persist) {
    const stored = await appendMessage(
      session.id,
      "user",
      storedContent(text, session),
      undefined,
      attachments,
    );
    // Реплику заберут обратно в поле — формы вхождений должны дождаться.
    if (payload.forms && payload.forms.length > 0) keepForms(stored.id, payload.forms);
  }
  // Токены, которых нет ни в истории, ни в черновике, больше не нужны.
  void collectAutoTokens(session.id);
  // Прежняя реплика из поля ввода больше не нужна: в контекст пойдёт новая.
  if (replace) {
    if (lifted.value?.message.id === replace.id) lifted.value = null;
    await removeMessage(replace);
  }
  const visible = session.id === activeSessionId.value;
  const history = (
    visible ? messages.value : await listMessages(session.id)
  )
    .filter(
      (m) =>
        m.id !== replace?.id &&
        m.role !== "system" &&
        (m.kind === undefined || m.kind === "text"),
    );
  const agentHistory = historyForAgent(history);
  await exchange(session, agent, outgoing, payload.images.map((img) => img.dataUrl), agentHistory);
  return true;
}

/** Отправить реплику из очереди немедленно: текущий ход прерывается. */
function sendQueuedNow(id: string): void {
  const item = queue.value.find((q) => q.id === id);
  if (!item) return;
  queue.value = queue.value.filter((q) => q.id !== id);
  const key = item.sessionId ?? activeSessionId.value;
  // Диалог свободен — реплика уходит сразу, чужие ходы её не ждут.
  if (!key || !isBusySession(key)) {
    startQueued(item);
    return;
  }
  immediate.value = { ...immediate.value, [key]: item };
  stopTurn(key);
}

function removeQueued(id: string): void {
  queue.value = queue.value.filter((q) => q.id !== id);
}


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

/** Один ход: отправка реплики агенту, приём ответа и его вложений. */
async function exchange(
  session: Session,
  agent: Agent,
  text: string,
  media: string[],
  history: Message[],
  allowResend = true,
): Promise<void> {
  stopDictation();
  lastText.value = text;
  const startedAt = Date.now();
  // Свой ход у своего диалога: другие диалоги работают параллельно.
  openTurn(session.id);
  patchTurn(session.id, {
    startedAt,
    state: stepTurn(
      stepTurn(idleTurn(), {
        type: "enqueue",
        clientTurnId: `${session.id}:${startedAt}`,
        text,
      }),
      { type: "start" },
    ),
  });
  // Ход помним в том же виде, что и история: в защищённом режиме — токенами.
  const pendingText = storedContent(text, session);
  // Запоминаем ход: если вкладку закроют до ответа, при следующем открытии догоним.
  rememberPendingTurn({ sessionId: session.id, text: pendingText, at: Date.now() });
  let failed = false;
  /**
   * Ход на сервере не значится и кадров в буфере нет: реплику надо отправить
   * заново (один раз, чтобы не устроить петлю при недоступном агенте).
   */
  let resend = false;
  const controller = new AbortController();
  patchTurn(session.id, { controller });
  const limit = agent.settings.callLimit;
  // Стрим, ошибки и подсказки — только этого диалога: фоновые не мешают открытому.
  const shown = () => session.id === activeSessionId.value;
  const fail = (text: string) => {
    if (shown()) error.value = text;
    else setSessionError(session.id, text);
  };
  const notify = (text: string, ttl?: number) => {
    if (shown()) showNotice(text, ttl);
  };
  if (shown()) error.value = "";
  else setSessionError(session.id, "");
  try {
    const key = await getAgentKey(agent);
    const response = await sendToAgent(
      agent,
      key,
      {
        message: text,
        media,
        sessionId: session.id,
        settings: agent.settings,
        history,
      },
      {
        signal: controller.signal,
        peers: agents.value,
        openKey: getAgentKey,
        events: {
          onTyping: (on) => {
            patchTurn(session.id, { typing: on });
          },
          onDelta: (_id, chunk) => {
            appendStream(session.id, chunk);
          },
          onMessage: async (m) => {
            await appendMessage(
              session.id,
              "assistant",
              storedContent(m.content, session),
              m.kind,
              undefined,
              Date.now() - startedAt,
              m.id,
              agent.id,
            );
          },
          onDelete: async (id) => {
            await removeMessageByServerId(session.id, id);
          },
          onNotice: (text) => {
            // Служебная плашка сервера: показываем статусом, ответа не ждём молча.
            if (shown()) showNotice(text);
          },
          onLinkState: (state) => {
            // Обрыв связи в фоне — не ошибка: строка статуса вместо красной плашки.
            if (!shown()) return;
            if (state === "restored") {
              showNotice(t("chat.link.restored"), 4_000);
            } else {
              showNotice(t("chat.link.reconnecting"), 30_000);
            }
          },
        },
      },
    );
    const incoming = await collectIncoming(agent, key, response.attachments ?? []);
    const reply = await appendMessage(
      session.id,
      "assistant",
      storedContent(response.reply, session),
      undefined,
      incoming,
      Date.now() - startedAt,
      response.serverId,
      agent.id,
      response.model ||
        (agent.config as { model?: string } | undefined)?.model ||
        agent.settings.llmModel,
      response.usage,
    );
    // Ответ уже в ленте — живое облачко убираем, чтобы не было двух одинаковых.
    patchTurn(session.id, { streaming: "" });
    // Успешный запрос: только теперь факт использования уходит в отчёт.
    // Упавший, отменённый или оборванный запрос сюда не доходит.
    reportAgentUse(agent, session, locale.value, response.model);
    // Пул и сводка считают лимит по модели внутри fallback.
    if (agent.protocol !== "model_pool" && agent.protocol !== "model_mix") {
      await recordCall(agent.id);
    }
    await refreshUsage();
    forgetPendingTurn(session.id, pendingText);
    if (autoSpeak.value && response.reply.trim() && shown()) {
      speak(reply.id, spokenContent(response.reply, reply.id));
    }
    if (limit > 0 && shown()) {
      notice.value = t("chat.remaining", { remaining: Math.max(0, limit - usedToday.value) });
    }
  } catch (e) {
    failed = true;
    // Отмена и смысловые ошибки — не догоняем; сетевые обрывы оставляем до повтора.
    const code = (e as { code?: string }).code;
    const retryable = !controller.signal.aborted &&
      code !== undefined &&
      ["network", "ws_closed", "ws_timeout", "ws_connect", "turn_lost"].includes(code);
    if (!retryable) forgetPendingTurn(session.id, pendingText);
    if (code === "turn_lost" && allowResend && !controller.signal.aborted) {
      // Сервер ход не начинал (сокет умер сразу после отправки) — повторяем.
      resend = true;
      fail("");
      notify(t("chat.link.resend"), 8_000);
    } else if (turnOf(session.id)?.stoppedByUser) {
      // «Стоп»: ход прекращён намеренно — это не ошибка, а сообщение-статус.
      fail("");
      notify(t("chat.stopped"));
    } else if (retryable && code !== "ws_timeout") {
      // Обрыв связи — не ошибка пользователя. Строка статуса вместо красной
      // плашки, ход догоняется сам, как только связь вернётся.
      fail("");
      notify(t("chat.link.lost"), 20_000);
      scheduleLinkRetry(session.id);
    } else {
      fail(describeError(e, t));
    }
  } finally {
    const state = turnOf(session.id)?.state;
    if (state) patchTurn(session.id, { state: stepTurn(state, { type: "complete" }) });
    closeTurn(session.id);
    await nextTick();
    if (session.id === activeSessionId.value) composerEl.value?.focus();
    if (resend) {
      // Повтор идёт с тем же текстом, но уже без права на ещё один повтор.
      void exchange(session, agent, text, media, history, false);
      return;
    }
    // «Отправить сейчас» важнее ошибки; иначе тянем следующую реплику этого диалога.
    const next = immediate.value[session.id];
    if (next) {
      const rest = { ...immediate.value };
      delete rest[session.id];
      immediate.value = rest;
      startQueued(next);
    }
    // Освободился слот — отдаём очередь тем диалогам, что ждут.
    // Упавший диалог сразу не переспрашиваем: очередь других важнее.
    void pumpQueue(failed ? session.id : undefined);
  }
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
  const history = historyForAgent(
    (visible ? messages.value : await listMessages(session.id)).filter(
      (item) => item.role !== "system" && (item.kind === undefined || item.kind === "text"),
    ),
  );
  await exchange(session, agent, forAgent(prompt, { agent, sessionId: session.id }), [], history);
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

/** Копирование без Clipboard API (http, старые вебвью на телефоне). */
function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** MD — исходный markdown, TXT — видимый текст без иконок таблицы. */
function downloadReply(message: Message, kind: "md" | "txt", event: MouseEvent): void {
  const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const visible = host?.closest(".chat-panel__message")?.querySelector(".chat-panel__content");
  const plain =
    visible instanceof HTMLElement && "innerText" in visible
      ? visible.innerText.trim()
      : message.content;
  const text = kind === "md" ? message.content : plain;
  const type = kind === "md" ? "text/markdown" : "text/plain";
  downloadBlob(`reply.${kind}`, new Blob([text], { type: `${type};charset=utf-8` }));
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
  if (!voiceAutoSend || !dictationListening.value) return;
  if (!draft.value.trim()) return;
  silenceTimer = window.setTimeout(() => {
    silenceTimer = 0;
    if (!voiceAutoSend || !dictationListening.value) return;
    if (!draft.value.trim()) return;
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


function toggleAutoSpeak(): void {
  setAutoSpeak(!autoSpeak.value);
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


/** Серверы читаем при открытии окна: их список меняется в «Подключениях». */
async function loadGenaServers(): Promise<void> {
  servers.value = await listServers();
}

async function loadRemoteSessions(): Promise<void> {
  serverDialogBusy.value = true;
  serverDialogError.value = "";
  try {
    serverSessions.value = await listServerSessions(serverChoice.value);
  } catch (e) {
    serverSessions.value = [];
    serverDialogError.value = e instanceof Error ? e.message : String(e);
  } finally {
    serverDialogBusy.value = false;
  }
}

/** Кнопка «＋ серверная сессия»: нет серверов — подсказка, один — сразу окно. */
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

async function addServerSession(): Promise<void> {
  serverNotice.value = "";
  if (servers.value.length === 0) await loadGenaServers();
  if (servers.value.length === 0) {
    serverNotice.value = t("chat.serverSessionNeedServer");
    return;
  }
  serverChoice.value = servers.value[0].id;
  serverDialog.value = true;
  await loadRemoteSessions();
}

async function onServerChoice(): Promise<void> {
  await loadRemoteSessions();
}

/** Новая сессия на сервере: создаём копию локально и открываем её. */
async function newServerSession(): Promise<void> {
  // Защита от двойного тапа: иначе на сервере появляются два пустых диалога,
  // и оба называются «Новый диалог».
  if (serverDialogBusy.value) return;
  const agentId = activeSession.value?.agentId ?? agents.value[0]?.id ?? "";
  serverDialogBusy.value = true;
  serverDialogError.value = "";
  try {
    const created = await createServerSession(serverChoice.value, t("chat.newDialog"), agentId);
    await loadSessions();
    serverDialog.value = false;
    await openSession(created.id);
  } catch (e) {
    serverDialogError.value = e instanceof Error ? e.message : String(e);
  } finally {
    serverDialogBusy.value = false;
  }
}

/** Продолжить существующую сессию с сервера. */
async function openRemoteSession(remoteId: string): Promise<void> {
  // Двойной тап по строке списка создавал вторую локальную копию того же диалога.
  if (serverDialogBusy.value) return;
  const agentId = activeSession.value?.agentId ?? agents.value[0]?.id ?? "";
  serverDialogBusy.value = true;
  serverDialogError.value = "";
  try {
    const session = await openServerSession(serverChoice.value, remoteId, agentId);
    await loadSessions();
    serverDialog.value = false;
    await openSession(session.id);
  } catch (e) {
    serverDialogError.value = e instanceof Error ? e.message : String(e);
  } finally {
    serverDialogBusy.value = false;
  }
}

/** «Сохранить в md» — локальная история, сервер не нужен. */
async function saveSessionMarkdown(withThoughts = false): Promise<void> {
  const session = activeSession.value;
  if (!session) return;
  mdMenuOpen.value = false;
  const list = await listMessages(session.id);
  downloadText(markdownFileName(session.title), sessionToMarkdown(session, list, { withThoughts }));
  mdSaved.value = true;
  window.setTimeout(() => {
    mdSaved.value = false;
  }, 1600);
}

async function togglePin(session: Session): Promise<void> {
  await pinSession(session.id, !session.pinned);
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

async function duplicate(session: Session): Promise<void> {
  const copy = await duplicateSession(session.id);
  if (copy) await openSession(copy.id);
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

function attachMessage(code: string): string {
  if (code === "too_large") return t("chat.attachError.size");
  return t("chat.attachError.type");
}

function documentErrorMessage(error: unknown): string {
  const code = error instanceof DocumentError ? error.code : "read";
  return t(`chat.fileError.${code}` as never);
}

function pickImages(): void {
  fileInput.value?.click();
}

function removeDocument(index: number): void {
  pendingDocs.value = pendingDocs.value.filter((_, i) => i !== index);
  fileError.value = "";
}

async function addFiles(files: File[]): Promise<void> {
  if (files.length === 0) return;
  attachError.value = "";
  fileError.value = "";
  for (const file of files) {
    // Документ превращаем в текст: сервер Pico принимает в media только картинки.
    if (documentKindOf(file)) {
      if (pendingDocs.value.length >= MAX_DOCUMENTS) {
        fileError.value = t("chat.attachError.count");
        break;
      }
      try {
        const prepared = await prepareDocument(file);
        pendingDocs.value = [...pendingDocs.value, prepared];
      } catch (e) {
        fileError.value = documentErrorMessage(e);
      }
      continue;
    }
    if (pendingImages.value.length >= MAX_IMAGES) {
      attachError.value = t("chat.attachError.count");
      break;
    }
    if (!supportsImages.value) {
      attachError.value = t("chat.attachError.type");
      continue;
    }
    try {
      const prepared = await prepareImage(file);
      pendingImages.value = [...pendingImages.value, prepared];
    } catch (e) {
      attachError.value =
        e instanceof ImageError ? attachMessage(e.code) : t("chat.attachError.type");
    }
  }
  await autoGrow();
}

async function onFilesPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  await addFiles(Array.from(input.files ?? []));
  input.value = "";
}

function removeImage(index: number): void {
  pendingImages.value = pendingImages.value.filter((_, i) => i !== index);
  attachError.value = "";
}

function onPaste(event: ClipboardEvent): void {
  const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (files.length === 0) return;
  event.preventDefault();
  void addFiles(files);
}

function onDrop(event: DragEvent): void {
  const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (files.length === 0) return;
  void addFiles(files);
}

/** Полный размер: из кеша blob-URL либо догружаем с авторизацией. */
async function openAttachment(attachment: MessageAttachment): Promise<void> {
  // Документ в лайтбоксе не показать: текстовые открываем на чтение,
  // остальные (pdf, zip, docx) — на скачивание, как раньше.
  if (attachment.kind === "file") {
    const kind = viewerKindOf(attachment.name ?? "", attachment.mime);
    if (kind) {
      await openDocViewer(attachment, kind);
      return;
    }
    await downloadAttachment(attachment);
    return;
  }
  if (!attachment.thumb && !attachment.refUrl) return;
  const agent = activeAgent.value;
  if (attachment.refUrl && agent?.address) {
    const cached = getCachedMedia(agent.address, attachment.refUrl);
    if (cached) {
      lightbox.value = cached;
      return;
    }
    try {
      const key = await getAgentKey(agent);
      lightbox.value = await fetchMediaBlob(agent.address, key, attachment.refUrl);
      return;
    } catch {
      // Сервер недоступен — остаётся миниатюра.
    }
  }
  lightbox.value = attachment.thumb ?? "";
}

const docViewerLabels = computed<ViewerLabels>(() => ({
  expand: t("chat.docView.expand"),
  collapse: t("chat.docView.collapse"),
  source: t("chat.docView.source"),
  rendered: t("chat.docView.rendered"),
  download: t("chat.attachDownload"),
  share: t("chat.attachShare"),
  close: t("chat.close"),
  loading: t("chat.docView.loading"),
  error: t("chat.docView.error"),
  empty: t("chat.docView.empty"),
}));

const docViewerHtml = computed(() =>
  docViewer.value
    ? viewerHtml(docViewer.value.kind, docViewer.value.text, uiLabels.value, {
        name: docViewer.value.attachment.name ?? "",
      })
    : "",
);

/**
 * Открыть текстовое вложение на чтение.
 *
 * Байты тянем по клику и только для тех типов, которые есть чем показать:
 * markdown, csv/tsv и обычный текст. Ошибка сети не закрывает модалку —
 * внутри остаётся кнопка «Скачать», чтобы файл не потерялся.
 */
async function openDocViewer(
  attachment: MessageAttachment,
  kind: ViewerKind,
): Promise<void> {
  const agent = activeAgent.value;
  if (!attachment.refUrl || !agent?.address) {
    await downloadAttachment(attachment);
    return;
  }
  docViewer.value = { attachment, kind, text: "" };
  docViewerLoading.value = true;
  docViewerError.value = "";
  try {
    const key = await getAgentKey(agent);
    const text = await fetchMediaText(agent.address, key, attachment.refUrl);
    if (docViewer.value?.attachment !== attachment) return;
    docViewer.value = { attachment, kind, text };
  } catch {
    if (docViewer.value?.attachment !== attachment) return;
    docViewerError.value = t("chat.docView.error");
  } finally {
    if (docViewer.value?.attachment === attachment) docViewerLoading.value = false;
  }
}

function closeDocViewer(): void {
  docViewer.value = null;
  docViewerLoading.value = false;
  docViewerError.value = "";
}

function downloadDocViewer(): void {
  const attachment = docViewer.value?.attachment;
  if (attachment) void downloadAttachment(attachment);
}

function shareDocViewer(): void {
  const attachment = docViewer.value?.attachment;
  if (attachment) void shareAttachment(attachment);
}

/** Скачать вложение из ленты (картинку или документ): байты тянутся по клику. */
async function downloadAttachment(attachment: MessageAttachment): Promise<void> {
  const agent = activeAgent.value;
  if (!attachment.refUrl || !agent?.address) return;
  try {
    const key = await getAgentKey(agent);
    await downloadMediaFile(agent.address, key, attachment.refUrl, attachment.name ?? "");
  } catch {
    attachError.value = t("chat.attachDownloadError");
  }
}

/** Отдать вложение в системное меню «Поделиться»; браузер не умеет — скачиваем. */
async function shareAttachment(attachment: MessageAttachment): Promise<void> {
  const agent = activeAgent.value;
  if (!attachment.refUrl || !agent?.address) return;
  try {
    const key = await getAgentKey(agent);
    const result = await shareMediaFile(
      agent.address,
      key,
      attachment.refUrl,
      attachment.name ?? "",
    );
    if (result === "unsupported") {
      await downloadMediaFile(agent.address, key, attachment.refUrl, attachment.name ?? "");
      attachError.value = t("chat.attachShareUnsupported");
    }
  } catch {
    attachError.value = t("chat.attachShareError");
  }
}

function onLightboxKey(event: KeyboardEvent): void {
  if (event.key === "Escape") lightbox.value = "";
}

watch(lightbox, (open) => {
  if (open) window.addEventListener("keydown", onLightboxKey, { once: true });
});

/** Нижняя граница видимой области: ниже неё список значений прячется под клавиатуру. */
const keyboardBottom = ref(typeof window === "undefined" ? 800 : window.innerHeight);

const chatPickStyle = computed(() => {
  const anchor = chatPickAnchor.value;
  if (!anchor) return undefined;
  return { left: `${anchor.left}px`, top: `${anchor.top}px` };
});

/** Высота видимой области: на мобильном клавиатура ужимает `visualViewport`. */
function syncViewport(): void {
  const viewport = window.visualViewport;
  const height = viewport?.height ?? window.innerHeight;
  const offset = viewport?.offsetTop ?? 0;
  keyboardBottom.value = offset + height;
  document.documentElement.style.setProperty("--app-vvh", `${Math.round(height)}px`);
  void scrollToBottom();
  void nextTick(updateJumpHints);
  if (fieldPick.value) void placeFieldPick();
  if (chatPick.value) void placeChatPick();
  // Экран повернули / вьюпорт сжался — меню md не должно вылезти за край.
  if (mdMenuOpen.value) clampMdMenu();
}

/**
 * Проекты на старте: миграция старых привязок и проверка активного проекта.
 * Ошибка не должна блокировать чат — проекты это надстройка над сессиями.
 */
/** Проекты для шапки: список и число диалогов в каждом. */
const headerProjects = ref<Project[]>([]);
const headerCounts = ref<Record<string, number>>({});
const headerLoose = ref(0);

async function refreshHeaderProjects(): Promise<void> {
  const [projects, allSessions] = await Promise.all([listProjects(), listSessions()]);
  headerProjects.value = projects;
  const { counts, loose } = countByProject(allSessions);
  headerCounts.value = counts;
  headerLoose.value = loose;
}

async function prepareProjects(): Promise<void> {
  try {
    await migrateProjectLinks();
    await refreshHeaderProjects();
    const id = activeProjectId.value;
    if (id && !headerProjects.value.some((project) => project.id === id)) setActiveProject(null);
  } catch {
    // Проекты недоступны — чат работает без них, история покажет свою ошибку.
  }
}

/**
 * Переключение проекта: если открытый диалог из другого проекта — уходим в
 * «новый диалог», который поднимет черновик выбранного проекта.
 */
function selectProject(id: string | null): void {
  if (id === activeProjectId.value) return;
  setActiveProject(id);
  const current = activeSession.value;
  if (current && (current.projectId ?? null) === id) return;
  newSession();
}

function openAllProjects(): void {
  historyOpen.value = true;
}

/** Модалка проекта: null — создаём, иначе правим выбранный. */
const projectModalOpen = ref(false);
const projectEditing = ref<Project | null>(null);
/** Проект, удаление которого ждёт подтверждения. */
const confirmProjectDelete = ref<Project | null>(null);

function openProjectCreate(): void {
  projectEditing.value = null;
  projectModalOpen.value = true;
}

function openProjectEditById(id: string): void {
  projectEditing.value = headerProjects.value.find((item) => item.id === id) ?? null;
  projectModalOpen.value = true;
}

function openProjectEdit(): void {
  if (activeProjectId.value) openProjectEditById(activeProjectId.value);
  else openProjectCreate();
}

type ProjectDraft = { name: string; color: string; description: string; context: string };

async function saveProject(draft: ProjectDraft): Promise<void> {
  try {
    if (projectEditing.value) {
      await updateProject(projectEditing.value.id, draft);
    } else {
      const created = await createProject(draft.name);
      await updateProject(created.id, draft);
      setActiveProject(created.id);
      newSession();
    }
    projectModalOpen.value = false;
    projectEditing.value = null;
    await refreshHeaderProjects();
  } catch (error) {
    showNotice(describeError(error));
  }
}

/**
 * Перенос диалога в проект из меню строки истории: сначала привязываем к
 * целевому, потом отпускаем прежний проект. Снятие старой привязки после
 * добавления — чтобы диалог ни на миг не остался без проекта при сбое.
 */
async function moveDialogToProject(payload: { sessionId: string; projectId: string | null }): Promise<void> {
  const session = sessions.value.find((item) => item.id === payload.sessionId);
  const from = session?.projectId ?? null;
  if (from === payload.projectId) return;
  try {
    if (payload.projectId) await addSessionToProject(payload.projectId, payload.sessionId);
    if (from) await removeSessionFromProject(from, payload.sessionId);
    await loadSessions();
    await refreshHeaderProjects();
  } catch (error) {
    showNotice(describeError(error));
  }
}

function askProjectDelete(id: string): void {
  projectModalOpen.value = false;
  confirmProjectDelete.value = headerProjects.value.find((item) => item.id === id) ?? null;
}

async function confirmProjectRemoval(): Promise<void> {
  const project = confirmProjectDelete.value;
  confirmProjectDelete.value = null;
  if (!project) return;
  try {
    await removeProject(project.id);
    if (activeProjectId.value === project.id) {
      setActiveProject(null);
      newSession();
    }
    await refreshHeaderProjects();
  } catch (error) {
    showNotice(describeError(error));
  }
}


watch(
  () => sessions.value.map((session) => session.id + ":" + (session.projectId ?? "")).join(","),
  () => {
    void refreshHeaderProjects();
  },
);

onMounted(() => {
  syncViewport();
  // Проекты: старые записи приводим к канону `session.projectId`, активный
  // проект проверяем — удалённый не должен оставаться в шапке.
  void prepareProjects();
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
  window.visualViewport?.addEventListener("resize", syncViewport);
  window.visualViewport?.addEventListener("scroll", syncViewport);
  window.addEventListener("resize", syncViewport);
  // Телефон: ввод открывается тапом по чату, а не занимает экран постоянно.
  compactQuery = window.matchMedia("(max-width: 720px)");
  syncCompact(compactQuery.matches);
  compactQuery.addEventListener("change", onCompactChange);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  window.addEventListener("beforeunload", onBeforeUnload);
  window.addEventListener("pagehide", flushDraft);
  window.addEventListener("pagehide", restoreLiftOnHide);
  window.addEventListener("pagehide", flushQueue);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onChatFocus);
  // Выделение в поле ввода: плашка «заменить на токен» под полем.
  document.addEventListener("selectionchange", onDocSelectionChange);
  document.addEventListener("pointerdown", onQuickOutside, true);
  window.addEventListener("keydown", onQuickKey);
  // Постоянное хранилище: IndexedDB не должна вычищаться при нехватке места.
  void navigator.storage?.persist?.();
  // Контент вырос (картинки, раскрытые шаги, стрим) — держим низ, если читатель там.
  if (typeof ResizeObserver !== "undefined") {
    threadObserver = new ResizeObserver(() => settleToBottom());
    if (threadEl.value) threadObserver.observe(threadEl.value);
  }
  // Док-оверлей меняет высоту (растёт поле ввода, очередь, подсказки) — держим запас ленты в актуальном виде.
  if (typeof ResizeObserver !== "undefined") {
    dockObserver = new ResizeObserver(() => syncDockSpace());
    if (dockEl.value) dockObserver.observe(dockEl.value);
    panelObserver = new ResizeObserver(() => syncDockSpace());
  }
  syncDockSpace();
  void nextTick(autoGrow);
  if (typeof ResizeObserver !== "undefined" && composerBoxEl.value) {
    composerObserver = new ResizeObserver(() => {
      const box = composerBoxEl.value;
      if (!box || measuringComposer) return;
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
  clearSilenceTimer();
  disposeTurns();
  window.visualViewport?.removeEventListener("resize", syncViewport);
  window.visualViewport?.removeEventListener("scroll", syncViewport);
  window.removeEventListener("resize", syncViewport);
  compactQuery?.removeEventListener("change", onCompactChange);
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  window.removeEventListener("beforeunload", onBeforeUnload);
  window.removeEventListener("pagehide", flushDraft);
  window.removeEventListener("pagehide", restoreLiftOnHide);
  window.removeEventListener("pagehide", flushQueue);
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("focus", onChatFocus);
  window.clearTimeout(tokenReloadTimer);
  document.removeEventListener("selectionchange", onDocSelectionChange);
  window.clearTimeout(selectionTimer);
  window.clearTimeout(feedSelectTimer);
  document.removeEventListener("pointerdown", onQuickOutside, true);
  window.removeEventListener("keydown", onQuickKey);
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
const DOC_ACCEPT = ".pdf,.docx,.xlsx,.txt,.md,.markdown,.csv,.tsv,.json,.log,.yml,.yaml";
const DOC_ACCEPT_IMAGES = `image/*,${DOC_ACCEPT}`;

/** Картинки и документы сообщения — для раздельной отрисовки в истории. */
function imagesOf(message: Message): MessageAttachment[] {
  return (message.attachments ?? []).filter((item) => item.kind === "image" && item.thumb);
}

function filesOf(message: Message): MessageAttachment[] {
  return (message.attachments ?? []).filter((item) => item.kind === "file");
}

function onRateChange(event: Event): void {
  const value = Number((event.target as HTMLSelectElement).value);
  if (Number.isFinite(value)) setSpeechRate(value);
}
</script>

<template>
  <section class="chat-panel" :class="{ 'is-tokens': isTokenSession(activeSession) }" @copy="onChatCopy">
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
    <!-- toolbar: только действия. Название диалога живёт в его вкладке, чтобы
         не дублироваться; без вкладок (истории нет) заголовок остаётся здесь. -->
    <div class="chat-panel__toolbar">
      <span
        v-if="recentTabs.length === 0"
        class="chat-panel__title-text"
        :aria-label="activeSession?.title || t('chat.selectOrCreate')"
        v-longpress="() => showTitle(activeSession?.title || '')"
      >
        {{ activeSession?.title || t("chat.newDialog") }}
      </span>
      <ProjectSwitcher
        :projects="headerProjects"
        :active-id="activeProjectId"
        :counts="headerCounts"
        :loose-count="headerLoose"
        @select="selectProject"
        @all="openAllProjects"
        @create="openProjectCreate"
        @edit="openProjectEdit"
      />
      <button
        type="button"
        class="chat-panel__tool"
        v-tip="t('chat.newDialog')"
        :aria-label="t('chat.newDialog')"
        :disabled="agents.length === 0"
        @click="newSession"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__tool"
        v-tip="t('chat.serverSession')"
        :aria-label="t('chat.serverSession')"
        :disabled="agents.length === 0"
        @click="addServerSession"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3.5" y="4" width="17" height="6" rx="1.6" />
          <rect x="3.5" y="14" width="17" height="6" rx="1.6" />
          <path d="M7 7h.01M7 17h.01" />
        </svg>
      </button>
      <button
        v-if="canToggleGuestMode"
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': activeSession?.continuation === 'view' }"
        v-tip="t('access.continuation') + ': ' + (activeSession?.continuation === 'view' ? t('access.read') : t('access.write'))"
        :aria-label="t('access.continuation')"
        :aria-pressed="activeSession?.continuation === 'view'"
        :disabled="guestModeBusy"
        @click="toggleGuestMode"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <template v-if="activeSession?.continuation === 'view'">
            <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
            <circle cx="12" cy="12" r="2.6" />
          </template>
          <path v-else d="M4 20h4L20 8a2.8 2.8 0 0 0-4-4L4 16v4z" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__tool"
        v-tip="t('chat.dialogs')"
        :aria-label="t('chat.dialogs')"
        :aria-pressed="historyOpen"
        @click="historyOpen = !historyOpen"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7" />
          <path d="M3 4v5h5" />
          <path d="M12 8v4l3 2" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__tool"
        v-if="isTokenSession(activeSession)"
        v-tip="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
        :aria-label="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
        :aria-pressed="!viewValues"
        @click="viewValues = !viewValues"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
          <circle cx="12" cy="12" r="2.6" />
          <path v-if="viewValues" d="M4 4l16 16" />
        </svg>
      </button>
      <button
        v-if="isTokenSession(activeSession)"
        type="button"
        class="chat-panel__tool"
        v-tip="t('chat.tokens.matches')"
        :aria-label="t('chat.tokens.matches')"
        @click="openDictionary"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 9h16M9 9v11" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': isTokenSession(activeSession), 'is-server': privacyModelOn }"
        v-tip="privacyShieldHint"
        :aria-label="privacyShieldHint"
        :aria-pressed="isTokenSession(activeSession)"
        @click="toggleTokenMode"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3l7 3v6c0 4.2-2.9 7.4-7 9-4.1-1.6-7-4.8-7-9V6z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
        <span
          v-if="privacyModelOn"
          class="chat-panel__shield-badge"
          :class="{ 'is-down': privacyModelDown }"
          aria-hidden="true"
        >S</span>
      </button>
      <div class="chat-panel__md-pick" data-md-trigger>
      <button
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': mdMenuOpen }"
        v-tip="mdSaved ? t('chat.saveMdDone') : t('chat.saveMd')"
        :aria-label="t('chat.saveMd')"
        :aria-expanded="mdMenuOpen"
        :disabled="!activeSession"
        @click="toggleMdMenu"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 4v10" />
          <path d="M8 10l4 4 4-4" />
          <path d="M5 19h14" />
        </svg>
      </button>
      <div
        v-if="mdMenuOpen"
        ref="mdMenuEl"
        class="chat-panel__md-menu"
        role="group"
        :aria-label="t('chat.saveMd')"
      >
        <label class="chat-panel__md-option">
          <input v-model="mdWithThoughts" type="checkbox" class="chat-panel__md-check" />
          <span>{{ t("chat.saveMdThoughts") }}</span>
        </label>
        <button
          type="button"
          class="chat-panel__md-run"
          @click="saveSessionMarkdown(mdWithThoughts)"
        >
          {{ t("chat.saveMdRun") }}
        </button>
      </div>
      </div>
      <button
        v-if="speechAvailable"
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': speakingId === 'chat' }"
        v-tip="speakingId === 'chat' ? t('chat.stopSpeaking') : t('chat.speakChat')"
        :aria-label="speakingId === 'chat' ? t('chat.stopSpeaking') : t('chat.speakChat')"
        :aria-pressed="speakingId === 'chat'"
        :disabled="messages.length === 0 && !liveStreaming"
        @click="speakChat"
      >
        <svg v-if="speakingId === 'chat'" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" rx="2" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 10v4" />
          <path d="M8 7v10" />
          <path d="M12 4v16" />
          <path d="M16 8v8" />
          <path d="M20 11v2" />
        </svg>
      </button>
      <button
        v-if="speechAvailable"
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': autoSpeak }"
        v-tip="t('chat.autoSpeak')"
        :aria-label="t('chat.autoSpeak')"
        :aria-pressed="autoSpeak"
        @click="toggleAutoSpeak"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M11 5 6 9H3v6h3l5 4z" />
          <path d="M16 9a4 4 0 0 1 0 6" />
          <path d="M19 6a8 8 0 0 1 0 12" />
        </svg>
      </button>
      <select
        v-if="speechAvailable"
        class="chat-panel__rate"
        :value="speechRate"
        v-tip="t('chat.speechRate')"
        :aria-label="t('chat.speechRate')"
        @change="onRateChange"
      >
        <option v-for="rate in SPEECH_RATES" :key="rate" :value="rate">{{ rate }}×</option>
      </select>
    </div>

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
        @close="tokenSheetOpen = false"
        @toggle-values="viewValues = !viewValues"
        @insert="insertTokenName"
        @open-tokens="openTokensTab"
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
      <HistorySheet
        :open="historyOpen"
        :sessions="sessions"
        :agents="agents"
        :servers="servers"
        :active-id="activeSessionId"
        :busy-ids="busySessionIds"
        :projects="headerProjects"
        :active-project-id="activeProjectId"
        @close="historyOpen = false"
        @create-project="openProjectCreate"
        @edit-project="openProjectEditById"
        @pick="onTabClick"
        @pin="togglePin"
        @duplicate="duplicate"
        @delete="confirmDeleteId = $event"
        @title="showTitle"
        @summary="summarizeDialog"
        @upload="sendDialogToServer"
        @tags="tagsTarget = $event"
        @move-project="moveDialogToProject"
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
        <div ref="threadEl" class="chat-panel__thread">
        <div v-if="hiddenCount > 0" class="chat-panel__earlier">
          <button type="button" class="chat-panel__earlier-btn" @click="showEarlier">
            {{ t("chat.showEarlier", { count: hiddenCount }) }}
          </button>
        </div>
        <template v-for="entry in renderedFeed" :key="entry.message.id">
          <div
            v-if="entry.message.role === 'assistant' && entry.message.kind !== 'thought' && turnThoughtText(entry.index)"
            class="chat-panel__thought"
            :class="{ 'is-open': thoughtExpanded(entry.message.id) }"
            @click="onThoughtTap($event, entry.message.id)"
          >
            <button
              type="button"
              class="chat-panel__thought-toggle"
              :aria-expanded="thoughtExpanded(entry.message.id)"
              @click="toggleThought(entry.message.id)"
            >
              <svg
                class="chat-panel__thought-chevron"
                viewBox="0 0 24 24"
                width="13"
                height="13"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
              <span>{{ t("chat.thought") }}</span>
              <span class="chat-panel__thought-count">{{ turnThoughts(entry.index).length }}</span>
            </button>
            <div class="chat-panel__thought-body">
              <div class="chat-panel__thought-inner">{{ turnThoughtText(entry.index) }}</div>
            </div>
          </div>
          <MessageBubble
            v-if="entry.message.kind !== 'thought'"
            :message="entry.message"
            :data-message-id="entry.message.id"
            :text="markedContent(entry.message.content, entry.message.id)"
            :edit-texts="(entry.message.edits ?? []).map((text) => displayContent(text))"
            :images="imagesOf(entry.message)"
            :files="filesOf(entry.message)"
            :role-name="roleLabel(entry.message)"
            :clock="messageClock(entry.message)"
            :elapsed="messageElapsed(entry.index)"
            :token-target="occurrenceMessageId === entry.message.id"
            :copied="copiedId === entry.message.id"
            :speaking="speakingId === entry.message.id"
            :speech-available="speechAvailable"
            :can-lift="entry.message.role === 'user' && !entry.message.kind"
            :can-regenerate="
              entry.message.role === 'assistant' && entry.index === feed.length - 1 && !busy
            "
            @lift="startEdit(entry.message)"
            @copy="copyText(entry.message.id, displayContent(entry.message.content, entry.message.id))"
            @speak="toggleSpeech(entry.message.id, spokenContent(entry.message.content, entry.message.id))"
            @download="(kind, event) => downloadReply(entry.message, kind, event)"
            @regenerate="regenerate(entry.message)"
            @open-attachment="openAttachment"
            @save-attachment="downloadAttachment"
            @share-attachment="shareAttachment"
            @markdown-click="onMarkdownClick"
            @message-click="onMessageClick($event, entry.message)"
            @image-load="scrollToBottom()"
          />
        </template>

        <div
          v-if="liveThoughtText"
          class="chat-panel__thought"
          :class="{ 'is-open': thoughtExpanded(LIVE_KEY) }"
          @click="onThoughtTap($event, LIVE_KEY)"
        >
          <button
            type="button"
            class="chat-panel__thought-toggle"
            :aria-expanded="thoughtExpanded(LIVE_KEY)"
            @click="toggleThought(LIVE_KEY)"
          >
            <svg
              class="chat-panel__thought-chevron"
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            <span>{{ t("chat.thought") }}</span>
            <span class="chat-panel__thought-count">{{ liveThoughts.length }}</span>
          </button>
          <div class="chat-panel__thought-body">
            <div class="chat-panel__thought-inner">{{ liveThoughtText }}</div>
          </div>
        </div>

        <article
          v-if="liveStreaming"
          class="chat-panel__message chat-panel__message--assistant"
        >
          <span class="chat-panel__role">
            <span v-if="activeTurn" class="chat-panel__time">{{
              formatClock(activeTurn.startedAt)
            }}</span>
            <span class="chat-panel__role-name">{{ agentRoleLabel() }}</span>
            <span v-if="liveElapsed" class="chat-panel__elapsed">{{ liveElapsed }}</span>
          </span>
          <div
            class="chat-panel__content md"
            @click="onMarkdownClick"
            v-html="mdHtml(liveStreaming, uiLabels)"
          ></div>
        </article>

        <div
          v-if="messages.length === 0 && !liveTyping && !liveStreaming"
          class="chat-panel__empty"
        >
          <p class="chat-panel__empty-text">{{ t("chat.messagesEmpty") }}</p>
          <p class="chat-panel__empty-title">{{ t("chat.starters.title") }}</p>
          <div class="chat-panel__starters">
            <button
              v-for="n in 3"
              :key="n"
              type="button"
              class="chat-panel__starter"
              :disabled="composerDisabled"
              @click="useStarter(n)"
            >
              {{ t(`chat.starters.${n}` as never) }}
            </button>
          </div>
        </div>
        <p v-if="liveTyping" class="chat-panel__thinking">
          {{ typingLabel }}<span v-if="liveElapsed" class="chat-panel__elapsed"> · {{ liveElapsed }}</span>
        </p>
        </div>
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
      <div
        v-if="feedPanel && feedSelection"
        class="chat-panel__selection is-feed"
        role="group"
        :aria-label="t('chat.tokens.selection')"
      >
        <span class="chat-panel__selection-text" :title="feedSelection.text">
          «{{ feedSelection.text }}»
        </span>
          <template v-if="feedMatch && !feedAlreadyToken">
          <span class="chat-panel__selection-target">⟦{{ feedMatch.name }}⟧</span>
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.replaceSelection')"
            :aria-label="t('chat.tokens.replaceSelection')"
            @click="replaceSelectionInMessage()"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m5 13 4 4L19 7" />
            </svg>
          </button>
        </template>
        <template v-else-if="feedAlreadyToken">
          <input
            v-model="feedName"
            class="chat-panel__selection-input"
            type="text"
            :placeholder="t('chat.tokens.dialogName')"
            :aria-label="t('chat.tokens.dialogName')"
            @keydown.enter.prevent="applyFeedDialogName()"
          />
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.dialogName')"
            :aria-label="t('chat.tokens.dialogName')"
            :disabled="!feedName.trim()"
            @click="applyFeedDialogName()"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m5 13 4 4L19 7" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.untokenize')"
            :aria-label="t('chat.tokens.untokenize')"
            @click="untokenizeSelectionInMessage"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </template>
        <template v-else>
          <input
            v-model="feedName"
            class="chat-panel__selection-input"
            type="text"
            :placeholder="t('tokens.name')"
            :aria-label="t('tokens.name')"
            @keydown.enter.prevent="createTokenFromFeed()"
          />
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.makeToken')"
            :aria-label="t('chat.tokens.makeToken')"
            :disabled="!feedName.trim()"
            @click="createTokenFromFeed"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <span
            v-if="nameSuggestions.length > 0"
            class="chat-panel__selection-suggest"
          >
            <button
              v-for="name in nameSuggestionGroups.dictionary"
              :key="`dict-${name}`"
              type="button"
              class="chat-panel__selection-sug"
              @click="feedName = name"
            >
              ⟦{{ name }}⟧
            </button>
            <button
              v-for="name in nameSuggestionGroups.dialog"
              :key="`dialog-${name}`"
              type="button"
              class="chat-panel__selection-sug is-dialog"
              @click="feedName = name"
            >
              ⟦{{ name }}⟧
            </button>
            </span>
          <label class="chat-panel__selection-case">
            <input v-model="feedShared" type="checkbox" />
            <span>{{ t("tokens.shared") }}</span>
          </label>
        </template>
        <button
          type="button"
          class="chat-panel__selection-close"
          v-tip="t('chat.cancel')"
          :aria-label="t('chat.cancel')"
          @click="clearFeedSelection"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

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
        <div
          v-if="isTokenSession(activeSession)"
          class="chat-panel__tokenbar"
          role="toolbar"
          :aria-label="t('chat.tokens.bar')"
        >
          <div class="chat-panel__tokenbar-actions">
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.matches')"
            :aria-label="t('chat.tokens.matches')"
            @click="openDictionary"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <path d="M4 9h16M9 9v11" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            data-token-trigger
            v-tip="t('chat.tokens.insert')"
            :aria-label="t('chat.tokens.insert')"
            :aria-expanded="tokenPickOpen"
            @click="toggleTokenPick"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 4H5v16h4" />
              <path d="M15 4h4v16h-4" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
            :aria-label="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
            :aria-pressed="!viewValues"
            @click="viewValues = !viewValues"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
              <circle cx="12" cy="12" r="2.6" />
              <path v-if="viewValues" d="M4 4l16 16" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__token-btn is-icon"
            v-tip="t('chat.tokens.exit')"
            :aria-label="t('chat.tokens.exit')"
            @click="leaveTokenMode"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 4H5v16h4" />
              <path d="M12 12h9" />
              <path d="m17 8 4 4-4 4" />
            </svg>
          </button>
          </div>
        </div>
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
        <PrivacyCheckPanel
          v-if="privacyPanelVisible"
          :findings="privacyFindings"
          :masked="privacyMasked"
          :auto-tokens="privacyAutoTokens"
          @mask="onPrivacyMask"
          @hide="onPrivacyHide"
          @decline="onPrivacyDecline"
          @return-token="onPrivacyReturnToken"
          @update:types="onPrivacyTypes"
          @undo="onPrivacyUndo"
          @dismiss="onPrivacyDismiss"
        />
        <div
          ref="composerBoxEl"
          class="chat-panel__composer-box"
          :class="[`is-buttons-${composerLayout}`, { 'is-recording': dictationListening }]"
        >
          <div class="chat-panel__composer-side">
          <div class="chat-panel__composer-lead">
          <div class="chat-panel__composer-edge chat-panel__composer-edge--top">
          <button
            v-if="composerTall"
            type="button"
            class="chat-panel__icon-btn chat-panel__clear"
            v-tip="t('chat.clearInput')"
            :aria-label="t('chat.clearInput')"
            @click="guardBlur(); clearComposer()"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          </div>
          <div class="chat-panel__composer-edge">
          <button
            type="button"
            class="chat-panel__icon-btn"
            v-tip="t('chat.attachFile')"
            :aria-label="t('chat.attachFile')"
            :disabled="composerDisabled"
            @click="guardBlur(); pickImages()"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20.5 11.5 12 20a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__icon-btn chat-panel__context-btn"
            :class="{ 'is-on': contextPickerOpen || contextChips.length > 0 }"
            v-tip="t('chat.ctx.add')"
            :aria-label="t('chat.ctx.add')"
            :aria-expanded="contextPickerOpen"
            :disabled="composerDisabled"
            @click="guardBlur(); openContextPicker()"
            @keydown="composerDisabled ? undefined : openContextPicker"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9" />
            </svg>
          </button>
          <div class="chat-panel__agent-pick" data-agent-trigger>
            <button
              type="button"
              class="chat-panel__icon-btn"
              :class="{ 'is-on': agentMenuOpen }"
              v-tip="t('chat.agent')"
              :aria-label="t('chat.agent')"
              :aria-expanded="agentMenuOpen"
              :disabled="composerDisabled || agents.length === 0"
              @click="guardBlur(); toggleAgentMenu()"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="3" />
                <path d="M5 19a7 7 0 0 1 14 0" />
              </svg>
            </button>
            <div
              v-if="agentMenuOpen"
              class="chat-panel__agent-menu"
              role="listbox"
              :aria-label="t('chat.agent')"
            >
              <button
                v-for="agent in agents"
                :key="agent.id"
                type="button"
                class="chat-panel__agent-option"
                :class="{ 'is-on': agent.id === (activeSession?.agentId || agentId) }"
                role="option"
                :aria-selected="agent.id === (activeSession?.agentId || agentId)"
                @click="chooseAgent(agent.id)"
              >
                {{ agent.name }}
              </button>
            </div>
          </div>
          </div>
          </div>
          <div class="chat-panel__field">
          <div
            v-if="isTokenSession(activeSession)"
            class="chat-panel__marks"
            aria-hidden="true"
          >
            <div
              class="chat-panel__marks-inner"
              :style="{
                transform: `translate(${-marksScroll.left}px, ${-marksScroll.top}px)`,
                paddingRight: marksGutter ? `${marksGutter}px` : undefined,
              }"
            >
              <span
                v-for="(part, i) in highlightParts"
                :key="i"
                :class="{
                  'is-token': part.token,
                  'is-offer': part.offer,
                  'is-candidate': part.candidate,
                  'is-auto': part.auto,
                }"
                >{{ part.text }}</span
              >
            </div>
          </div>
          <textarea
            ref="composerEl"
            v-model="composerField"
            class="chat-panel__input"
            rows="1"
            enterkeyhint="enter"
            :placeholder="composerPlaceholder"
            :aria-label="composerPlaceholder"
            :disabled="composerDisabled"
            @keydown="onComposerKey"
            @pointerdown="onComposerPointerDown"
            @input="onComposerInput"
            @select="onComposerSelect"
            @pointerup="onComposerPointerUp"
            @touchend="onComposerPointerUp"
            @keyup="onComposerRelease"
            @mouseup="onComposerRelease"
            @focus="onComposerSelectSoon"
            @paste="onPaste"
            @scroll="onComposerScroll"
          />
          </div>
          </div>
          <div class="chat-panel__composer-actions">
          <div class="chat-panel__composer-edge chat-panel__composer-edge--top">
          <button
            v-if="composerCollapsible"
            type="button"
            class="chat-panel__icon-btn chat-panel__collapse"
            v-tip="t('chat.collapseInput')"
            :aria-label="t('chat.collapseInput')"
            @click="guardBlur(); collapseComposer()"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          </div>
          <div class="chat-panel__composer-edge">
          <div class="chat-panel__composer-stack chat-panel__composer-stack--voice">
            <button
              v-if="dictationAvailable"
              type="button"
              class="chat-panel__icon-btn chat-panel__mic"
              :class="{ 'is-listening': dictationListening }"
              v-tip="dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
              :aria-label="dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
              :aria-pressed="dictationListening"
              :disabled="composerDisabled"
              @click="guardBlur(); onDictateToggle()"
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
              class="chat-panel__icon-btn"
              data-quick-trigger
              v-tip="t('chat.quickReplies')"
              :aria-label="t('chat.quickReplies')"
              :aria-expanded="quickOpen"
              :disabled="composerDisabled"
              @click="guardBlur(); toggleQuick()"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M13 2 5 13.5h6L10 22l9-12h-6z" />
              </svg>
            </button>
          </div>
          <div class="chat-panel__composer-stack chat-panel__composer-stack--send">
            <button
              v-if="busy"
              type="button"
              class="chat-panel__send is-stop"
              v-tip="t('chat.stop')"
              :aria-label="t('chat.stop')"
              @click="stop"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <rect x="5" y="5" width="14" height="14" rx="2.5" />
              </svg>
            </button>
            <button
              type="button"
              class="chat-panel__send is-primary"
              v-tip="t('chat.send')"
              :aria-label="t('chat.send')"
              :disabled="!canSend"
              @click="send"
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 12h15" />
                <path d="m13 6 6 6-6 6" />
              </svg>
            </button>
          </div>
          </div>
          </div>
          <div
            v-if="fieldPick"
            ref="fieldPickEl"
            class="chat-panel__pick"
            :class="{ 'is-placed': fieldPickAnchor, 'is-below': fieldPickAnchor?.below }"
            :style="
              fieldPickAnchor
                ? { left: `${fieldPickAnchor.left}px`, top: `${fieldPickAnchor.top}px` }
                : undefined
            "
            role="group"
            :aria-label="t('chat.tokens.selection')"
          >
            <div class="chat-panel__pick-col">
              <div class="chat-panel__pick-head">
                <button
                  v-if="!fieldPick.tokenized"
                  type="button"
                  class="chat-panel__pick-bubble is-token"
                  :title="fieldPick.text"
                  v-tip="t('chat.tokens.replaceSelection')"
                  :aria-label="t('chat.tokens.replaceSelection')"
                  @click="guardBlur(); applyFieldPick('token')"
                >
                  ⟦{{ fieldPick.name }}⟧
                </button>
                <span v-else class="chat-panel__pick-bubble is-token">⟦{{ fieldPick.name }}⟧</span>
                <button
                  v-if="fieldPick.tokenized"
                  type="button"
                  class="chat-panel__pick-close"
                  v-tip="t('chat.tokens.untokenize')"
                  :aria-label="t('chat.tokens.untokenize')"
                  @click="guardBlur(); closeFieldPick()"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <span v-if="fieldPick.tokenized && fieldSpellings.length > 0" class="chat-panel__pick-list">
                <button
                  v-for="spelling in fieldSpellings"
                  :key="spelling"
                  type="button"
                  class="chat-panel__pick-bubble"
                  @click="guardBlur(); applyFieldSpelling(spelling)"
                >
                  {{ spelling }}
                </button>
              </span>
            </div>
          </div>
          <span
            class="chat-panel__grip"
            role="separator"
            aria-orientation="horizontal"
            v-tip="t('chat.resizeInput')"
            :aria-label="t('chat.resizeInput')"
            @pointerdown="onComposerGripDown"
            @dblclick="resetComposerHeight"
          />
        </div>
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

        <div
          v-if="selectionBanner"
          class="chat-panel__selection"
          role="group"
          :aria-label="t('chat.tokens.selection')"
        >
          <span class="chat-panel__selection-text" :title="bannerFragment">
            «{{ bannerFragment }}»
          </span>
          <template v-if="(selectionMatch || occurrenceToken) && !selectionAlreadyToken">
            <span class="chat-panel__selection-target">⟦{{ bannerToken }}⟧</span>
            <span v-if="occurrenceTotal > 1" class="chat-panel__selection-nav">
              <button
                type="button"
                class="chat-panel__selection-arrow"
                v-tip="t('chat.tokens.prevOccurrence')"
                :aria-label="t('chat.tokens.prevOccurrence')"
                @click="stepOccurrence(-1)"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m14 6-6 6 6 6" />
                </svg>
              </button>
              <span class="chat-panel__selection-count">
                {{ t("chat.tokens.occurrence", { index: occurrenceIndex + 1, total: occurrenceTotal }) }}
              </span>
              <button
                type="button"
                class="chat-panel__selection-arrow"
                v-tip="t('chat.tokens.nextOccurrence')"
                :aria-label="t('chat.tokens.nextOccurrence')"
                @click="stepOccurrence(1)"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m10 6 6 6-6 6" />
                </svg>
              </button>
            </span>
            <span v-if="bannerScope" class="chat-panel__selection-scope">{{ bannerScope }}</span>
            <button
              v-if="!selectionAlreadyToken"
              type="button"
              class="chat-panel__token-btn is-icon"
              v-tip="t('chat.tokens.replaceSelection')"
              :aria-label="t('chat.tokens.replaceSelection')"
              @click="onReplaceClick"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m5 13 4 4L19 7" />
              </svg>
            </button>
            <button
              v-if="occurrenceTotal > 1 && tokenSessionNow"
              type="button"
              class="chat-panel__token-btn chat-panel__selection-all"
              @click="askReplaceAll"
            >
              {{ t("chat.tokens.replaceAll", { count: occurrenceTotal }) }}
            </button>
          </template>
          <template v-else>
            <input
              v-model="selectionName"
              class="chat-panel__selection-input"
              type="text"
              :placeholder="selectionAlreadyToken ? t('chat.tokens.dialogName') : t('tokens.name')"
              :aria-label="selectionAlreadyToken ? t('chat.tokens.dialogName') : t('tokens.name')"
              @keydown.enter.prevent="selectionAlreadyToken ? applySelectionDialogName() : createTokenFromSelection()"
            />
            <button
              type="button"
              class="chat-panel__token-btn is-icon"
              v-tip="selectionAlreadyToken ? t('chat.tokens.dialogName') : t('chat.tokens.makeToken')"
              :aria-label="selectionAlreadyToken ? t('chat.tokens.dialogName') : t('chat.tokens.makeToken')"
              :disabled="!selectionName.trim()"
              @click="selectionAlreadyToken ? applySelectionDialogName() : createTokenFromSelection()"
            >
              <svg v-if="selectionAlreadyToken" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m5 13 4 4L19 7" />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <span
              v-if="nameSuggestions.length > 0"
              class="chat-panel__selection-suggest"
            >
              <button
                v-for="name in nameSuggestionGroups.dictionary"
                :key="`dict-${name}`"
                type="button"
                class="chat-panel__selection-sug"
                @click="selectionName = name"
              >
                ⟦{{ name }}⟧
              </button>
              <button
                v-for="name in nameSuggestionGroups.dialog"
                :key="`dialog-${name}`"
                type="button"
                class="chat-panel__selection-sug is-dialog"
                @click="selectionName = name"
              >
                ⟦{{ name }}⟧
              </button>
            </span>
            <label v-if="!selectionAlreadyToken" class="chat-panel__selection-case">
              <input v-model="selectionCaseSensitive" type="checkbox" />
              <span>{{ t("tokens.caseSensitive") }}</span>
            </label>
            <label v-if="!selectionAlreadyToken" class="chat-panel__selection-case">
              <input v-model="selectionShared" type="checkbox" />
              <span>{{ t("tokens.shared") }}</span>
            </label>
          </template>
          <span v-if="occurrenceBlockedHint" class="chat-panel__selection-hint">
            {{ occurrenceBlockedHint }}
          </span>
          <button
            type="button"
            class="chat-panel__selection-close"
            v-tip="t('chat.cancel')"
            :aria-label="t('chat.cancel')"
            @click="dismissSelection"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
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
            @click="guardBlur(); dismissChatPick"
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

    <ProjectModal
      :open="projectModalOpen"
      :project="projectEditing"
      @save="saveProject"
      @cancel="projectModalOpen = false"
      @remove="askProjectDelete"
    />

    <ConfirmModal
      :open="Boolean(confirmProjectDelete)"
      :title="t('project.delete')"
      :message="t('project.deleteMessage', { name: confirmProjectDelete?.name ?? '' })"
      :confirm-label="t('project.delete')"
      :cancel-label="t('chat.cancel')"
      @confirm="confirmProjectRemoval"
      @cancel="confirmProjectDelete = null"
    />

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

    <div v-if="serverDialog" class="server-sheet" role="dialog" :aria-label="t('chat.serverSession')">
      <button
        type="button"
        class="server-sheet__backdrop"
        :aria-label="t('chat.close')"
        @click="serverDialog = false"
      />
      <div class="server-sheet__panel">
        <div class="server-sheet__head">
          <strong>{{ t("chat.serverSession") }}</strong>
          <button type="button" class="server-sheet__close" @click="serverDialog = false">×</button>
        </div>
        <label v-if="servers.length > 1" class="server-sheet__label">
          <span>{{ t("chat.serverSessionPick") }}</span>
          <select v-model="serverChoice" @change="onServerChoice">
            <option v-for="item in servers" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <button
          type="button"
          class="server-sheet__new"
          :disabled="serverDialogBusy"
          @click="newServerSession"
        >
          ＋ {{ t("chat.serverSessionNew") }}
        </button>
        <p v-if="serverDialogError" class="error small">{{ serverDialogError }}</p>
        <p class="server-sheet__label">{{ t("chat.serverSessionList") }}</p>
        <p v-if="serverDialogBusy" class="muted small">{{ t("connections.servers.checking") }}</p>
        <p v-else-if="serverSessions.length === 0" class="muted small">
          {{ t("chat.serverSessionEmpty") }}
        </p>
        <div v-else class="server-sheet__list">
          <button
            v-for="item in serverSessions"
            :key="item.id"
            type="button"
            :disabled="serverDialogBusy"
            @click="openRemoteSession(item.id)"
          >
            <span>{{ item.title }}</span>
            <small>{{ item.messageCount ?? 0 }} · {{ new Date(item.updatedAt).toLocaleDateString() }}</small>
          </button>
        </div>
      </div>
    </div>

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

<style scoped>
/* --- Каркас: как .ai-chat-panel ------------------------------------------- */
.chat-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0;
  /* Высоту отдаёт колонка .app: шапка, плашки и подвал занимают своё место,
     панель забирает остаток. Фиксированный вычет ломался, когда плашек не было
     или их было несколько. */
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  overflow: hidden;
}

.chat-panel__toolbar {
  /* Строки над лентой не сжимаются: иначе при нехватке высоты (плашка обновления,
     ландшафт) браузер режет их, и заголовки вкладок уезжают под край панели. */
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
}

.chat-panel__title {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 8px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
  text-align: start;
  cursor: pointer;
}

.chat-panel__title:hover {
  background: var(--panel-2);
}

.chat-panel__title-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  font-size: 0.92rem;
}

.chat-panel__rename {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 8px;
}

.chat-panel__agentbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px 6px;
  border-bottom: 1px solid var(--border);
}

.chat-panel__agent {
  width: auto;
  max-width: min(240px, 46vw);
  min-width: 0;
  padding: 4px 8px;
  font-size: 0.82rem;
}

.chat-panel__badge {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.chat-panel__usage {
  margin-inline-start: auto;
  color: var(--muted);
  font-size: 0.75rem;
  white-space: nowrap;
}

/* --- Stage и история ------------------------------------------------------ */
.chat-panel__stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.chat-panel__messages {
  flex: 1 1 auto;
  min-height: 0;
  padding: 0;
  overflow-y: auto;
}

/* Обёртка нужна ResizeObserver: рост контента возвращает читателя к низу. */
.chat-panel__thread {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
}

/* Футер сразу под полем ввода, одной низкой строкой. */
.chat-panel__footer {
  flex: 0 0 auto;
  margin: 0;
  line-height: 1;
}

.chat-panel__footer :deep(.app-footer) {
  padding: 0 2px 2px;
  border-top: 0;
  background: transparent;
  line-height: 1;
}

/* Кнопка «показать раньше»: над окном рендера, по центру, ненавязчивая. */
.chat-panel__earlier {
  display: flex;
  justify-content: center;
  padding: 2px 0 4px;
}

.chat-panel__earlier-btn {
  border: 1px dashed var(--border);
  background: transparent;
  color: var(--muted);
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 0.78rem;
  cursor: pointer;
}

.chat-panel__earlier-btn:hover {
  color: var(--text);
  border-color: var(--accent);
}

/* --- Пузыри: как .ai-chat-panel__message --------------------------------- */




/* Время появления сообщения — мелко, в начале строки автора. */

/* Живой счётчик хода: виден всё время, пока агент работает. */
.chat-panel__turn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 6px;
  padding: 3px 10px;
  align-self: flex-start;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  /* Как кнопки в доке: полупрозрачная, чтобы не спорить с лентой. */
  opacity: 0.62;
}

.chat-panel__turn svg {
  flex: 0 0 auto;
  opacity: 0.8;
}

/* На телефоне без открытого поля ввода — в доке, рядом со «Стоп». */
.chat-panel__turn.is-dock {
  margin: 0;
  align-self: center;
  padding: 6px 12px;
  font-size: 0.74rem;
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  border-color: color-mix(in srgb, var(--accent) 30%, var(--border));
  color: var(--text);
}

/* Длительность ответа: «42 с», «1 мин 05 с». */




/* Кнопка шагов хода: иконка-шеврон + счётчик шагов. */
.chat-panel__action--steps {
  width: auto;
  gap: 2px;
  padding: 0 5px;
}

.chat-panel__action-count {
  font-size: 0.68rem;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

/* --- Размышления: строка с шевроном, текст приглушённый (как в Cursor) --- */
.chat-panel__thought {
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.chat-panel__thought-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: stretch;
  width: 100%;
  min-height: 26px;
  padding: 3px 6px 3px 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 0.76rem;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
}

.chat-panel__thought.is-open {
  cursor: pointer;
}

.chat-panel__thought-toggle:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--panel-2) 65%, transparent);
}

.chat-panel__thought-chevron {
  flex: 0 0 auto;
  transition: transform 0.15s ease;
}

.chat-panel__thought.is-open .chat-panel__thought-chevron {
  transform: rotate(90deg);
}

.chat-panel__thought-body {
  display: grid;
  grid-template-rows: 0fr;
  align-self: stretch;
  transition: grid-template-rows 0.18s ease;
}

.chat-panel__thought.is-open .chat-panel__thought-body {
  grid-template-rows: 1fr;
}

.chat-panel__thought-inner {
  overflow: hidden;
  min-height: 0;
  margin-left: 7px;
  padding-left: 10px;
  border-left: 2px solid color-mix(in srgb, var(--border) 80%, transparent);
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__thought.is-open .chat-panel__thought-inner {
  padding-top: 4px;
  padding-bottom: 2px;
}

.chat-panel__thinking {
  margin: 0;
  color: var(--muted);
  font-size: 0.8rem;
  font-style: italic;
}

/* --- Dock: композер как в AiChatPanel ------------------------------------ */
.chat-panel__dock {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: auto;
  padding: 0 8px 4px;
}

/* Мягкая маска: сообщения «уходят» под композер, а не обрываются. */
.chat-panel__dock::before {
  content: "";
  position: absolute;
  inset-inline: 0;
  top: -18px;
  height: 18px;
  background: linear-gradient(to top, var(--panel), transparent);
  pointer-events: none;
}

.chat-panel__composer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
}

.chat-panel__composer-box {
  position: relative;
  display: flex;
  /* Колонки кнопок тянутся на высоту поля: кнопки прижимаются к низу,
     текст занимает всю ширину между ними. */
  align-items: stretch;
  gap: 6px;
  padding: 5px 6px 5px 10px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel-2);
}

/* Ручка ручного растяжения поля на его верхней границе: тянем вверх — выше,
   вниз — ниже, двойной клик — сброс. */
.chat-panel__grip {
  position: absolute;
  left: 50%;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 8px;
  transform: translate(-50%, -50%);
  color: var(--muted);
  opacity: 0.55;
  cursor: ns-resize;
  touch-action: none;
}

.chat-panel__grip::after {
  content: "";
  width: 20px;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
  box-shadow: 0 -3px 0 currentColor;
}

.chat-panel__grip:hover {
  opacity: 1;
  color: var(--text);
}

/* Защищённый режим: поле ввода заметно отличается от обычного диалога. */
.chat-panel__composer.is-token-mode .chat-panel__composer-box {
  border-color: var(--tokens-edge);
  background: var(--tokens-bg);
}

.chat-panel__composer.is-token-mode .chat-panel__composer-box:focus-within {
  border-color: var(--accent);
}

/* ── Поле ввода: кнопки слева и справа вокруг текста ────────────────
   Раскладка идёт от числа видимых строк (правило Сергея 27.11.2026):
     • одна и две строки — кнопки в ряд с каждой стороны, как в однострочном
                           поле (is-buttons-row);
     • три строки и больше — столбец с каждой стороны на любом экране
                           (is-buttons-column, базовая раскладка): слева три
                           кнопки, справа три;
     • четыре строки — сверху колонок добавляются «Очистить» и «Свернуть».
   Отдельной раскладки для двух строк больше нет: ей требовалось минимум
   три строки высоты, и поле перескакивало 1 → 3, минуя две. */

/* Левая часть: кнопки и поле. */
.chat-panel__composer-side {
  display: flex;
  flex: 1 1 auto;
  /* Кнопки тянутся на высоту поля, поле — по тексту (align-self: flex-start). */
  align-items: stretch;
  gap: 4px;
  min-width: 0;
}

/* Левая колонка: очистить сверху, скрепка и агент снизу. */
.chat-panel__composer-lead {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

/* Правая колонка: свернуть сверху, микрофон и отправка снизу. */
.chat-panel__composer-actions {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

/* Четыре строки: «Очистить» и «Свернуть» — верх своей колонки,
   остальные кнопки остаются внизу. */
.chat-panel__composer-box.is-buttons-column .chat-panel__composer-edge--top {
  margin-block-end: auto;
}

/* В столбце кнопки мельче (26px): очистить + скрепка + агент = 82px,
   это ровно высота трёх строк поля — колонка не выпирает за рамку. */
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-lead
  .chat-panel__icon-btn,
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-actions
  .chat-panel__icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 9px;
}

.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-lead
  .chat-panel__icon-btn
  svg,
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-actions
  .chat-panel__icon-btn
  svg {
  width: 16px;
  height: 16px;
}

/* Одна и две строки: весь набор кнопок каждой стороны — в один ряд, по центру
   по вертикали (в однострочном поле кнопки сидят на середине, а не по нижней
   кромке). */
.chat-panel__composer-box.is-buttons-row {
  align-items: center;
}

.chat-panel__composer-box.is-buttons-row .chat-panel__composer-lead,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-actions,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-edge,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-stack {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
}

/* Группы внутри колонки тоже вертикальные, без своего ряда. */
.chat-panel__composer-stack {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.chat-panel__composer-stack .chat-panel__icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 9px;
}

.chat-panel__composer-stack .chat-panel__icon-btn svg {
  width: 16px;
  height: 16px;
}

/* Группа кнопок в колонке — тоже столбец, не ряд. */
.chat-panel__composer-edge {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

/* Узкие кнопки: набор не съедает ширину текста. */
.chat-panel__composer-box .chat-panel__icon-btn,
.chat-panel__composer-box .chat-panel__send,
.chat-panel__composer-box .chat-panel__send.is-stop {
  width: 28px;
  height: 28px;
}

.chat-panel__composer-box .chat-panel__icon-btn svg,
.chat-panel__composer-box .chat-panel__send svg {
  width: 16px;
  height: 16px;
}

/* «Очистить» — верх левой колонки. */
.chat-panel__clear {
  color: var(--muted);
  opacity: 0.75;
}

.chat-panel__clear:hover:not(:disabled) {
  color: var(--danger);
  opacity: 1;
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}

.chat-panel__composer-box:focus-within {
  border-color: var(--accent);
}

.chat-panel__composer-box.is-recording {
  border-color: var(--danger);
}

.chat-panel__field {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  /* Высота — по полю, иначе подложка выше текста и подсветка съезжает. */
  align-self: flex-start;
  min-width: 0;
}

/* Подложка поля: тот же шрифт и переносы, что у textarea, но текст прозрачный —
   видно только фон под ⟦токенами⟧. Лежит под полем, тапы не перехватывает.
   Переносы задаются здесь, а не наследуются: у .chat-panel__field по умолчанию
   white-space: normal, и подсветка ломалась бы по словам, а поле — по символам;
   отсюда и наползание строк друг на друга по высоте. */
.chat-panel__marks {
  position: absolute;
  inset: 0;
  z-index: 0;
  padding: 6px 0;
  overflow: hidden;
  color: transparent;
  font-size: 0.9rem;
  line-height: 1.4;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
  pointer-events: none;
  user-select: none;
}

/* Внутренний слой едет за прокруткой поля: он и есть «страница» текста. */
.chat-panel__marks-inner {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__marks .is-token {
  border-radius: 3px;
  background: var(--token-mark);
}

/* Ещё не заменённая форма справочника: другой цвет, тап решает судьбу. */
.chat-panel__marks .is-offer {
  border-radius: 3px;
  background: var(--token-offer);
}

/* Токен поставило автоскрытие, а не человек. */
.chat-panel__marks .is-token.is-auto {
  background: var(--token-auto);
}

/* Находка щита ПД: пока не скрыта, стоит в тексте открытым значением. */
.chat-panel__marks .is-candidate {
  border-radius: 3px;
  background: var(--token-candidate);
}

.chat-panel__input {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  align-self: center;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  user-select: text;
  -webkit-user-select: text;
  /* Высоту считает autoGrow() по замеру строк; field-sizing: content
     конфликтует с ним и даёт мерцание на границе строк. */
  padding: 6px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font-size: 0.9rem;
  line-height: 1.4;
  resize: none;
  overflow-y: auto;
  scrollbar-gutter: stable;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__input:focus {
  outline: none;
}

/* Подсказка мельче текста, но строка та же: иначе глифы сидят выше середины поля. */
.chat-panel__input::placeholder {
  font-size: 0.72rem;
  line-height: calc(0.9rem * 1.4);
  letter-spacing: -0.02em;
  white-space: nowrap;
  text-overflow: ellipsis;
}

@media (max-width: 720px) {
  .chat-panel__marks,
  .chat-panel__input {
    font-size: 1rem;
  }
  .chat-panel__input::placeholder {
    font-size: 0.84rem;
    line-height: 1.4;
  }
  /* Кнопки держим узкими на телефоне: в ряду (одна строка) они не должны
     съедать ширину у текста. Раскладка по строкам от этого не меняется. */
  .chat-panel__composer-box .chat-panel__icon-btn,
  .chat-panel__composer-box .chat-panel__send,
  .chat-panel__composer-box .chat-panel__send.is-stop {
    width: 28px;
    height: 28px;
  }
}

.chat-panel__icon-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.chat-panel__icon-btn:hover:not(:disabled) {
  color: var(--text);
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

.chat-panel__icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.chat-panel__mic.is-listening,
.chat-panel__mic.is-listening:hover:not(:disabled) {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  animation: gena-mic-pulse 1.4s ease-in-out infinite;
}

@keyframes gena-mic-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--danger) 45%, transparent);
  }
  50% {
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--danger) 0%, transparent);
  }
}

.chat-panel__send {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
  color: var(--text);
  cursor: pointer;
}

.chat-panel__send.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}

.chat-panel__send:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* Стоп рядом с отправкой: маленький, чтобы не спорить с основной кнопкой. */
.chat-panel__send.is-stop {
  width: 30px;
  height: 30px;
  align-self: center;
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  border-radius: 9px;
  color: var(--danger);
}

.chat-panel__recording {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 0;
  padding: 6px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
  font-size: 0.78rem;
  font-weight: 600;
}

.chat-panel__recording-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--danger);
  animation: gena-recording-dot 1.2s ease-in-out infinite;
}

@keyframes gena-recording-dot {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.25;
  }
}

.chat-panel__warning {
  margin: 0;
  color: var(--danger);
  font-size: 0.78rem;
}

.chat-panel__notice {
  margin: 0;
  color: var(--ok);
  font-size: 0.75rem;
}

.chat-panel__link {
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: inherit;
  text-decoration: underline;
  cursor: pointer;
}

/* --- Реплика, забранная в поле ввода ------------------------------------ */
/* Плашка стоит в потоке формы: выше кнопок токенов (они висят абсолютно
   над полем), поэтому ничего её не перекрывает. */
.chat-panel__lift {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  padding: 4px 8px;
  border: 1px dashed var(--accent);
  border-radius: 10px;
  color: var(--muted);
  font-size: 0.72rem;
}




@media (max-width: 720px) {
  .chat-panel {
    border-radius: 0;
    border-inline: 0;
  }
  .chat-panel__toolbar {
    padding: 4px 6px;
  }
  .chat-panel__title-text {
    font-size: 0.95rem;
  }
  .chat-panel__dock {
    padding-bottom: calc(8px + env(safe-area-inset-bottom));
  }
}

/* --- Пустое состояние: стартеры ------------------------------------------ */
.chat-panel__empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 16px;
  text-align: center;
}

.chat-panel__empty-text,
.chat-panel__empty-title {
  margin: 0;
  color: var(--muted);
  font-size: 0.84rem;
}

.chat-panel__empty-title {
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.chat-panel__starters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.chat-panel__starter {
  padding: 6px 10px;
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.8rem;
}

.chat-panel__starter:hover:not(:disabled) {
  border-color: var(--accent);
}

/* --- Вложения ------------------------------------------------------------ */
.chat-panel__file {
  display: none;
}





.chat-panel__lightbox {
  position: fixed;
  inset: 0;
  z-index: 9998;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.82);
}

.chat-panel__lightbox img {
  max-width: 100%;
  max-height: 100%;
  border-radius: 8px;
  object-fit: contain;
}
/* Скорость озвучки: компактный select рядом с кнопкой динамика. */
.chat-panel__rate {
  flex: 0 0 auto;
  width: auto;
  height: 32px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
  color: var(--text);
  font-size: 0.78rem;
}

/* Документы в истории сообщений: бейджи под текстом. */




/* --- Единый блок размышлений: счётчик мыслей ---------------------------- */
.chat-panel__thought-count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 0.7rem;
  line-height: 18px;
  text-align: center;
}

/* --- Телефон: ввод по тапу, поверх ленты -------------------------------- */
.chat-panel__open-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}

/* Строка-приглашение: понятный вход в поле ввода, тап по ней открывает ввод. */
.chat-panel__open-input {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--muted);
  font: inherit;
  font-size: 0.86rem;
  text-align: start;
  cursor: text;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
}

.chat-panel__open-input svg {
  flex: 0 0 auto;
  opacity: 0.8;
}

.chat-panel__open-input span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chat-panel__open-input:hover,
.chat-panel__open-input:focus-visible {
  color: var(--text);
  border-color: var(--accent);
}

.chat-panel__quick-trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 46px;
  height: 46px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--panel-2);
  color: var(--accent);
  opacity: 0.62;
  cursor: pointer;
  transition: opacity 0.15s ease, border-color 0.15s ease;
}

.chat-panel__quick-trigger:hover,
.chat-panel__quick-trigger:focus-visible {
  opacity: 1;
  color: var(--text);
  border-color: var(--accent);
}

.chat-panel__quick-trigger.is-listening,
.chat-panel__quick-trigger.is-listening:hover:not(:disabled) {
  opacity: 1;
  color: var(--danger);
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 16%, var(--panel-2));
  animation: gena-mic-pulse 1.4s ease-in-out infinite;
}

.chat-panel__quick-trigger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* «Стоп» в доке: полупрозрачная круглая кнопка, видна пока агент работает */
.chat-panel__open-stop {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 46px;
  height: 46px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--panel-2);
  color: var(--danger);
  opacity: 0.62;
  cursor: pointer;
  transition: opacity 0.15s ease, border-color 0.15s ease;
}

.chat-panel__open-stop:hover,
.chat-panel__open-stop:focus-visible {
  opacity: 1;
  border-color: var(--danger);
  color: var(--text);
}

/* --- Шевроны прокрутки: по центру правого края --------------------------- */
.chat-panel__jump {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: none;
}

.chat-panel__jump-btn {
  pointer-events: auto;
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--panel);
  color: var(--muted);
  opacity: 0.55;
  cursor: pointer;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
  transition: opacity 140ms ease, color 140ms ease;
}

.chat-panel__jump-btn:hover,
.chat-panel__jump-btn:active {
  opacity: 0.95;
  color: var(--text);
}

/* --- Защищённый режим: отдельный тип диалога --------------------------------- */
/* Фон заметно меняется (не color-mix — он не во всех WebView), в нём
   полупрозрачный замок — видно, что диалог защищённый. */
.chat-panel.is-tokens {
  isolation: isolate;
  /* Все кнопки, облачка и подсветки внутри панели берут --accent.
     В этом режиме он тёплый, чтобы не спорить с красным фоном. */
  --accent: var(--tokens-accent);
  border-color: var(--tokens-edge);
  background-color: var(--tokens-bg);
  background-image: linear-gradient(180deg, var(--tokens-tint), transparent 62%);
}

.chat-panel__watermark {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  color: var(--tokens-mark);
  opacity: 0.16;
}

.chat-panel__watermark svg {
  position: absolute;
  width: min(46%, 280px);
  height: auto;
}

.chat-panel__watermark svg:nth-child(1) {
  top: 12%;
  left: 6%;
}

.chat-panel__watermark svg:nth-child(2) {
  top: 38%;
  right: 4%;
  width: min(58%, 360px);
}

.chat-panel__watermark svg:nth-child(3) {
  bottom: 6%;
  left: 22%;
  width: min(40%, 240px);
}

:deep(.md-token),
:deep(.md-offer) {
  border-radius: 3px;
  box-decoration-break: clone;
}

/* Только фон: box-shadow «кольцом» раздувал строку и залезал на соседнюю. */
:deep(.md-token) {
  background: var(--token-mark);
}

:deep(.md-offer) {
  background: var(--token-offer);
}

:deep(.md-candidate) {
  border-radius: 3px;
  box-decoration-break: clone;
  background: var(--token-candidate);
}

:deep(.md-token.is-auto) {
  background: var(--token-auto);
}

/* Панель кнопок токенов над полем — прозрачная: под ней видна лента,
   сплошным остаётся только само поле ввода. */
.chat-panel.is-tokens .chat-panel__dock.is-overlay {
  background: transparent;
  border-top-color: transparent;
  box-shadow: none;
  /* Пустые места панели пропускают тапы к ленте — срабатывают только кнопки. */
  pointer-events: none;
}

/* Маска дока рисует полосу цвета панели как раз под кнопками токенов. */
.chat-panel.is-tokens .chat-panel__dock::before {
  display: none;
}

.chat-panel.is-tokens .chat-panel__dock.is-overlay > * {
  pointer-events: auto;
}

.chat-panel__tokenbar {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  box-shadow: none;
  /* Над полем, но вне потока: лента идёт под кнопками, полосы фона нет.
     Прижимаем к правому краю поля ввода: слева уже стоит кнопка-глаз. */
  position: absolute;
  z-index: 6;
  bottom: calc(100% + 6px);
  inset-inline-end: 6px;
  max-width: calc(100% - 12px);
  pointer-events: none;
}

/* Подпись режима: видно, что диалог защищённый, ещё до нажатия кнопок. */
/* Строка кнопок под подписью. */
.chat-panel__tokenbar-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
  pointer-events: none;
}

.chat-panel__tokenbar-actions::-webkit-scrollbar {
  display: none;
}

.chat-panel__tokenbar .chat-panel__token-btn {
  pointer-events: auto;
}

.chat-panel__tokenbar::-webkit-scrollbar {
  display: none;
}

.chat-panel__tokenbar-lock {
  display: inline-flex;
  flex: 0 0 auto;
  padding: 0 2px;
  color: var(--danger);
}

/* Подложки у панели нет и при выключенном режиме: остаются только кнопки. */
.chat-panel__tokenbar.is-off {
  padding: 0;
  border: 0;
  background: none;
}

.chat-panel__token-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}

.chat-panel__token-toggle:hover,
.chat-panel__token-toggle:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.chat-panel__token-btn {
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  line-height: 1.2;
  cursor: pointer;
}

/* Иконочная кнопка панели: компактный квадрат, смысл — в тултипе. */
.chat-panel__token-btn.is-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border-radius: 8px;
  color: var(--muted);
}

.chat-panel__token-btn.is-icon:hover,
.chat-panel__token-btn.is-icon:focus-visible {
  color: var(--text);
  border-color: var(--tokens-edge);
}

/* Кнопки панели токенов — того же размера, что кнопки шапки чата
   (.chat-panel__tool: 32×32, на телефоне 40×40). */
.chat-panel__tokenbar .chat-panel__token-btn {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 0.82rem;
}

.chat-panel__tokenbar .chat-panel__token-btn.is-icon {
  width: 32px;
  height: 32px;
  border-radius: 10px;
}

.chat-panel__tokenbar .chat-panel__token-toggle {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 0.82rem;
}

/* Кнопки шапки и панели токенов — крупнее на компьютере. Композер сюда
   НЕ входит: у него свои размеры (32px в строку, 26px в столбце), и общее
   правило 40×40 раньше перебивало столбец — кнопки не сжимались. */
@media (min-width: 721px) {
  .chat-panel__token-btn.is-icon,
  .chat-panel__tokenbar .chat-panel__token-btn.is-icon,
  .chat-panel__selection-close,
  .chat-panel__pick-close,
  .chat-panel__selection-arrow {
    width: 40px;
    height: 40px;
  }

  .chat-panel__token-btn.is-icon svg,
  .chat-panel__tokenbar .chat-panel__token-btn.is-icon svg,
  .chat-panel__selection-close svg,
  .chat-panel__pick-close svg,
  .chat-panel__selection-arrow svg {
    width: 22px;
    height: 22px;
  }

  .chat-panel__composer-box .chat-panel__icon-btn,
  .chat-panel__composer-box .chat-panel__send,
  .chat-panel__composer-box .chat-panel__send.is-stop {
    width: 28px;
    height: 28px;
  }

  .chat-panel__composer-box .chat-panel__icon-btn svg,
  .chat-panel__composer-box .chat-panel__send svg {
    width: 16px;
    height: 16px;
  }
}

@media (max-width: 720px) {
  .chat-panel__tokenbar .chat-panel__token-btn {
    min-height: 40px;
    padding: 0 12px;
    font-size: 0.88rem;
  }

  .chat-panel__tokenbar .chat-panel__token-btn.is-icon {
    width: 40px;
    height: 40px;
  }

  .chat-panel__tokenbar .chat-panel__token-toggle {
    min-height: 40px;
    padding: 0 12px;
    font-size: 0.88rem;
  }
}

.chat-panel__token-btn:hover,
.chat-panel__token-btn:focus-visible {
  border-color: var(--accent);
}

.chat-panel__token-btn[aria-pressed="true"] {
  border-color: var(--accent);
  color: var(--accent);
}

.chat-panel__token-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.chat-panel__token-btn.is-exit {
  margin-inline-start: auto;
  color: var(--muted);
}

.chat-panel__token-btn.is-primary {
  border-color: var(--accent);
  color: var(--accent);
}

/* Подтверждение первой отправки в токеновом диалоге. */
.chat-panel__token-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  border-radius: 10px;
  background: color-mix(in srgb, var(--panel-2) 86%, var(--accent) 14%);
}

.chat-panel__token-confirm-text {
  flex: 1 1 220px;
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.3;
  color: var(--text);
}

.chat-panel__token-confirm-actions {
  display: flex;
  gap: 4px;
}

/* Плашка действий с выделением — над полем, не двигает его. */
.chat-panel__selection {
  position: absolute;
  z-index: 8;
  left: 0;
  right: 0;
  bottom: calc(100% + 4px);
  max-height: min(46vh, 320px);
  overflow-y: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  padding: 3px 5px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  /* Длинное нажатие не должно выделять подписи и звать системное «Копировать»:
     из-за этого имена токенов рвутся посередине ручками выделения. */
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}

/* Облачко выбора токена в ленте сообщений: вторая сторона слова и крестик
   рядом. Координаты приходят из места выделения (позиционируется инлайном).
   Разметка стоит внутри .chat-panel, а он обрезает содержимое (overflow: hidden):
   облачко, поднятое над словом, у верхнего края панели срезалось бы целиком. */
.chat-panel__pick {
  position: absolute;
  z-index: 6;
  display: flex;
  align-items: flex-start;
  gap: 4px;
  max-width: calc(100% - 8px);
  /* Пустое место вокруг облачка не мешает тапам по полю. */
  pointer-events: none;
}




/* Пока место не посчитано, облачко не мелькает в углу поля. */
.chat-panel__pick:not(.is-placed) {
  visibility: hidden;
  left: 0;
  top: 0;
}

.chat-panel__pick > * {
  pointer-events: auto;
}

.chat-panel__pick.is-chat {
  /* Настоящий fixed: .chat-panel обрезает содержимое, и absolute внутри него
     у верхнего края просто исчезал. Верх и левый край считает placeChatPick:
     облачко садится над подсветкой или под ней, если сверху места нет. */
  position: fixed;
  z-index: 30;
}

.chat-panel__pick-col {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  min-width: 0;
}

.chat-panel__pick-head {
  display: flex;
  align-items: center;
  gap: 4px;
}

.chat-panel__pick-list {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  max-height: min(160px, 32dvh);
  overflow-y: auto;
}

.chat-panel__pick-bubble {
  max-width: min(240px, 70vw);
  overflow: hidden;
  padding: 3px 9px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
  color: var(--accent);
  font: inherit;
  font-size: 0.78rem;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.chat-panel__pick-bubble.is-token {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.chat-panel__pick-bubble:hover,
.chat-panel__pick-bubble:focus-visible {
  background: var(--panel-2);
}

/* Крестик стоит рядом с облачком, а не внутри него. */
.chat-panel__pick-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--panel);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.16);
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}

.chat-panel__pick-close:hover {
  border-color: var(--accent);
  color: var(--text);
}

/* Плашка выделения в ленте: между лентой и полем ввода, не поверх него. */
.chat-panel__selection.is-feed {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 4px);
  margin: 0;
  background: var(--panel);
  max-height: min(46vh, 320px);
  overflow-y: auto;
}

/* Подсказки имени: то, что предложил словарь выделения. */
.chat-panel__selection-suggest {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  gap: 3px;
}

.chat-panel__selection-sug {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px dashed color-mix(in srgb, var(--accent) 45%, var(--border));
  border-radius: 999px;
  background: var(--panel);
  color: var(--accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.72rem;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
}

.chat-panel__selection input,
.chat-panel__selection textarea {
  -webkit-user-select: text;
  user-select: text;
}

.chat-panel__selection-sug:hover,
.chat-panel__selection-sug:focus-visible {
  border-style: solid;
}

.chat-panel__selection-sug.is-used {
  border-style: solid;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

/* Имена, которые уже встречаются в этом диалоге, но не в справочнике:
   второй группой, тем же размером, но пунктиром и без заливки. */
.chat-panel__selection-sug.is-dialog {
  border-style: dotted;
  background: transparent;
  color: var(--muted);
}

.chat-panel__selection-text {
  max-width: 45%;
  overflow: hidden;
  font-size: 0.75rem;
  color: var(--muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-panel__selection-target {
  color: var(--accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.75rem;
}

/* Стрелки по вхождениям: «2 из 5», назад и вперёд. */
.chat-panel__selection-nav {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 0 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
}

.chat-panel__selection-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: none;
  color: var(--muted);
  cursor: pointer;
}

.chat-panel__selection-arrow:hover,
.chat-panel__selection-arrow:focus-visible {
  background: var(--panel);
  color: var(--text);
}

.chat-panel__selection-count {
  min-width: 34px;
  font-size: 0.68rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.chat-panel__selection-scope {
  font-size: 0.66rem;
  color: var(--muted);
  white-space: nowrap;
}

/* «Заменить все N» — заметная кнопка рядом с галочкой. */
.chat-panel__selection-all {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 0.72rem;
  white-space: nowrap;
  cursor: pointer;
}

.chat-panel__selection-all:hover,
.chat-panel__selection-all:focus-visible {
  border-color: var(--accent);
}

/* Галочка «учитывать регистр» — свойство нового токена, по умолчанию снята. */
.chat-panel__selection-case {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 0.68rem;
  color: var(--muted);
  white-space: nowrap;
  cursor: pointer;
}

.chat-panel__selection-case input {
  width: 12px;
  height: 12px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.chat-panel__selection-case:hover {
  color: var(--text);
}

/* Почему часть вхождений не меняется: токен, часть слова, не тот режим. */
.chat-panel__selection-hint {
  flex: 1 1 100%;
  font-size: 0.66rem;
  color: var(--muted);
}

/* Текущее вхождение в ленте — рамка, чтобы было видно, что меняем. */

.chat-panel__selection-input {
  flex: 1 1 120px;
  min-width: 80px;
  padding: 3px 6px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.76rem;
}

.chat-panel__selection-input:focus {
  outline: none;
  border-color: var(--accent);
}

.chat-panel__selection-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-inline-start: auto;
  width: 22px;
  height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}

.chat-panel__selection-close:hover {
  border-color: var(--border);
  color: var(--text);
}

.chat-panel__token-pick {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: calc(100% + 6px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: min(50vh, 340px);
  overflow-y: auto;
  padding: 8px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 -10px 28px rgba(0, 0, 0, 0.22);
}

.chat-panel__quick {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: calc(100% + 6px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: min(50vh, 340px);
  overflow-y: auto;
  padding: 8px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 -10px 28px rgba(0, 0, 0, 0.22);
}

.chat-panel__quick-item {
  flex: 0 0 auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.chat-panel__quick-item:hover {
  border-color: var(--accent);
}

.chat-panel__quick-agent {
  margin: 0;
  padding: 0 4px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.3;
  text-align: center;
}

.chat-panel__agent-pick {
  position: relative;
  display: flex;
  flex: 0 0 auto;
}

/* Мини-меню «Сохранить в md»: галочка «вместе с размышлениями» + кнопка.
   Панель вниз от кнопки, прижата к правому краю: кнопка стоит у края тулбара. */
.chat-panel__md-pick {
  position: relative;
  display: flex;
  flex: 0 0 auto;
}

.chat-panel__md-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 240px;
  max-width: min(300px, calc(100vw - 16px));
  padding: 8px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
}

.chat-panel__md-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  color: var(--text);
  font-size: 0.86rem;
  line-height: 1.3;
  cursor: pointer;
}

.chat-panel__md-option:hover {
  background: var(--panel-2);
}

/* Глобальные input/select/textarea получают width:100%, padding и рамку —
   для чекбокса это даёт 206px вместо 16px и выпихивает текст из меню. */
.chat-panel__md-check {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin: 2px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  accent-color: var(--accent);
  cursor: pointer;
}

.chat-panel__md-run {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.88rem;
  cursor: pointer;
}

.chat-panel__md-run:hover {
  border-color: var(--accent);
}

.chat-panel__agent-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 180px;
  max-width: min(280px, 70vw);
  max-height: min(40vh, 280px);
  overflow-y: auto;
  padding: 6px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.2);
}

.chat-panel__agent-option {
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.88rem;
  text-align: start;
  cursor: pointer;
}

.chat-panel__agent-tag {
  margin-inline-start: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 0.72rem;
  vertical-align: 1px;
}

.chat-panel__agent-option:hover,
.chat-panel__agent-option.is-on {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.chat-panel__icon-btn.is-on {
  color: var(--accent);
}

.chat-panel__dock.is-overlay {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: 30;
  /* Панель выступает над полем ввода ровно на столько же, на сколько снизу. */
  padding-top: 8px;
  padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
  background: var(--panel);
  border-top: 1px solid var(--border);
  box-shadow: 0 -10px 28px rgba(0, 0, 0, 0.22);
}

.chat-panel__dock.is-overlay::before {
  display: none;
}

/* Телефон без ввода: панель прозрачная — над лентой висят только полупрозрачные
   кнопки «Стоп» и молния. Сплошная панель появляется вместе с полем ввода. */
.chat-panel__dock.is-float {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: 30;
  padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
  background: transparent;
  border: 0;
  box-shadow: none;
  pointer-events: none;
}

.chat-panel__dock.is-float > * {
  pointer-events: auto;
}

/* Сама дорожка кнопок пропускает тапы к чату — срабатывают только кнопки. */
.chat-panel__dock.is-float .chat-panel__open-row {
  pointer-events: none;
}

.chat-panel__dock.is-float .chat-panel__open-row > * {
  pointer-events: auto;
}

.chat-panel__dock.is-float::before {
  display: none;
}

/* Служебные плашки над лентой не должны теряться на тексте сообщений. */
.chat-panel__dock.is-float .chat-panel__warning,
.chat-panel__dock.is-float .chat-panel__notice {
  padding: 4px 8px;
  border-radius: 10px;
  background: var(--panel);
}
</style>

<style>
/* ---------- Кнопки-иконки и приглушённый текст ----------
   Общие для ChatView и HistorySheet, поэтому глобально (по-прежнему
   под префиксом chat-panel__, в другие экраны не течёт). */
.chat-panel__tool {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.chat-panel__tool:hover:not(:disabled) {
  color: var(--text);
  background: var(--panel-2);
}

.chat-panel__tool:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.chat-panel__tool.is-on {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

/* Щит в режиме «поиск ПД моделью»: только бейдж S, без обводки кнопки. */
.chat-panel__tool.is-server {
  box-shadow: none;
}

/* S-бейдж у щита: сидит внутри кнопки, под иконкой справа, за край не вылезает. */
.chat-panel__shield-badge {
  position: absolute;
  right: 5px;
  bottom: 5px;
  min-width: 11px;
  height: 11px;
  padding: 0 2px;
  border-radius: 4px;
  background: transparent;
  color: currentColor;
  font-size: 0.5rem;
  font-weight: 700;
  line-height: 11px;
  text-align: center;
  pointer-events: none;
}

.chat-panel__tool.is-server .chat-panel__shield-badge.is-down {
  color: var(--muted);
  opacity: 0.75;
}

.chat-panel__tool.is-text {
  width: auto;
  padding: 0 10px;
  font-size: 0.82rem;
}

.chat-panel__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.chat-panel__action:hover {
  color: var(--text);
  background: var(--panel-2);
}

.chat-panel__action.is-on {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.chat-panel__muted {
  margin: 0;
  color: var(--muted);
  font-size: 0.86rem;
}

.chat-panel__action.is-danger:hover {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

@media (max-width: 720px) {
  .chat-panel__tool {
    width: 40px;
    height: 40px;
  }
  .chat-panel__tool.is-text {
    min-height: 40px;
    font-size: 0.88rem;
  }
  .chat-panel__action {
    width: 32px;
    height: 32px;
  }
  .chat-panel__muted {
    font-size: 0.9rem;
  }
}

@media (min-width: 1100px) {
  .chat-panel__title-text {
    font-size: 1rem;
  }
}

/* ---------- Markdown в ленте (lib/markdown.ts) ----------
   Приходит через v-html: scoped-атрибут на вставленные элементы не попадает,
   поэтому эти правила глобальные. */

.chat-panel__content.md {
  white-space: normal;
}

.chat-panel__content.md > :first-child {
  margin-top: 0;
}

.chat-panel__content.md > :last-child {
  margin-bottom: 0;
}

.md p,
.md ul,
.md ol,
.md blockquote,
.md .md-code,
.md .md-table {
  margin: 0 0 0.5em;
}

.md h1,
.md h2,
.md h3,
.md h4,
.md h5,
.md h6 {
  margin: 0.6em 0 0.35em;
  line-height: 1.3;
  font-weight: 600;
}

.md h1 {
  font-size: 1.05rem;
}

.md h2 {
  font-size: 1rem;
}

.md h3,
.md h4,
.md h5,
.md h6 {
  font-size: 0.92rem;
}

.md ul,
.md ol {
  padding-left: 1.15em;
}

.md li {
  margin: 0.15em 0;
}

.md blockquote {
  padding-left: 0.6em;
  border-left: 2px solid var(--border);
  color: var(--muted);
}

.md hr {
  margin: 0.6em 0;
  border: 0;
  border-top: 1px solid var(--border);
}

.md code {
  padding: 0.05em 0.3em;
  border-radius: 5px;
  background: var(--panel-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.82em;
}

.md a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
}

/* Блок кода: отдельная панель, шапка с языком и кнопкой «Копировать». */
.md-code {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel-2);
  overflow: hidden;
}

.md-code__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 1px 4px 1px 10px;
  border-bottom: 1px solid var(--border);
  font-size: 0.66rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

.md-code__copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.md-code__copy:hover,
.md-code__copy:focus-visible {
  background: rgba(127, 127, 127, 0.18);
  color: var(--text);
}

.md-code__copy::before {
  content: "";
  width: 14px;
  height: 14px;
  background: currentColor;
  -webkit-mask: var(--md-icon-copy) center / contain no-repeat;
  mask: var(--md-icon-copy) center / contain no-repeat;
}

.md-code__copy--done {
  color: var(--ok);
}

.md-code__copy--done::before {
  -webkit-mask-image: var(--md-icon-check);
  mask-image: var(--md-icon-check);
}

.md-code__pre {
  margin: 0;
  padding: 8px 10px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  font-size: 0.78rem;
  line-height: 1.5;
}

.md-code__pre code {
  padding: 0;
  background: none;
  border-radius: 0;
  white-space: pre;
}

/* Таблица: горизонтальный скролл внутри своего блока, тонкая серая сетка ячеек. */
.md-table {
  --md-grid: color-mix(in srgb, var(--border) 85%, transparent);
}

.md-table__scroll {
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  border: 1px solid var(--md-grid);
  border-radius: 8px;
}

.md-table__tools {
  display: flex;
  gap: 2px;
  margin-top: 4px;
  user-select: none;
}

.md-table__tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.md-table__tool:hover,
.md-table__tool:focus-visible {
  background: rgba(127, 127, 127, 0.18);
  color: var(--text);
}

.md-table__tool::before {
  content: "";
  width: 14px;
  height: 14px;
  background: currentColor;
  -webkit-mask: var(--md-icon-copy) center / contain no-repeat;
  mask: var(--md-icon-copy) center / contain no-repeat;
}

.md-table__csv::before {
  -webkit-mask-image: var(--md-icon-csv);
  mask-image: var(--md-icon-csv);
}

.md-table__xlsx::before {
  -webkit-mask-image: var(--md-icon-xlsx);
  mask-image: var(--md-icon-xlsx);
}

.md-table__tool--done {
  color: var(--ok);
}

.md-table__tool--done::before {
  -webkit-mask-image: var(--md-icon-check);
  mask-image: var(--md-icon-check);
}

.chat-panel__export {
  width: auto;
  flex: 0 0 auto;
  padding: 0 5px;
  font: inherit;
  font-size: 0.62rem;
  letter-spacing: 0.04em;
  user-select: none;
}

.md-table table {
  border-collapse: collapse;
  width: max-content;
  min-width: 100%;
  font-size: 0.8rem;
}

.md-table th,
.md-table td {
  padding: 4px 8px;
  border: 1px solid var(--md-grid);
  text-align: left;
  white-space: nowrap;
}

.md-table thead th {
  background: var(--panel-2);
  font-weight: 600;
}

/* Внешнюю рамку рисует обёртка — у крайних ячеек своих линий не нужно. */
.md-table thead tr > * {
  border-top: 0;
}

.md-table tr > *:first-child {
  border-inline-start: 0;
}

.md-table tr > *:last-child {
  border-inline-end: 0;
}

.md-table tr:last-child > * {
  border-bottom: 0;
}


/* Заголовок диалога: теперь текст, а не кнопка — правится только карандашом. */
.chat-panel__toolbar > .chat-panel__title-text {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.chat-panel__notice {
  flex: 0 0 auto;
  margin: 0;
  padding: 6px 12px;
  font-size: 12px;
  background: var(--panel-2);
  border-bottom: 1px solid var(--border);
}

.chat-panel__notice--error {
  color: var(--danger, #c0392b);
}

.server-sheet {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.server-sheet__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
}

.server-sheet__panel {
  position: relative;
  width: min(460px, 100%);
  max-height: min(560px, 80dvh);
  overflow: auto;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.28);
}

.server-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.server-sheet__close {
  border: 0;
  background: transparent;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  color: var(--muted);
}

.server-sheet__label {
  display: block;
  margin: 12px 0 6px;
  color: var(--muted);
  font-size: 12px;
}

.server-sheet__label select {
  display: block;
  width: 100%;
  margin-top: 4px;
}

.server-sheet__new {
  width: 100%;
  padding: 10px;
  border: 1px dashed var(--border);
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
}

.server-sheet__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.server-sheet__list button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  text-align: start;
  cursor: pointer;
}

.server-sheet__list small {
  color: var(--muted);
}
</style>
