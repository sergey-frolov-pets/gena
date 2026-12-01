/**
 * Доставка реплики агенту: проверки, создание диалога, запись в историю, ход.
 *
 * Здесь собрано то, что раньше лежало в `ChatView.dispatch` одним куском на
 * 120 строк и перемешивало шесть чужих доменов: подключение агента, токены,
 * историю, контекст соседних диалогов, лимит вызовов и сам ход. Порядок шагов
 * важен (токены — до создания диалога, иначе сумма попадёт в заголовок), и
 * держать его в одном месте проще, чем во вью.
 *
 * Всё состояние и все действия приходят снаружи: композабл ничего не знает
 * про `storage/db` и не держит собственных ref'ов. Так его можно проверить
 * подставными функциями, без моков на полпроекта.
 */
import type { Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { documentsToMessage } from "@/lib/documents";
import type { ContextChip } from "@/lib/context-bridge";
import { resolveContext, withContext } from "@/lib/context-resolve";
import { forAgent } from "@/lib/tokens/outgoing";
import type { Agent, Message, MessageAttachment, Session } from "@/storage/types";
import type { PreparedImage } from "@/lib/images";
import type { PreparedDocument } from "@/lib/documents";
import type { FindingType } from "@/domain/privacy/detect";
import type { MessageKind, MessageRole } from "@/storage/types";

/** Что уходит в агента: текст, картинки, документы и соседние диалоги. */
export interface ComposerPayload {
  text: string;
  images: PreparedImage[];
  docs: PreparedDocument[];
  forms?: readonly string[];
  context?: readonly ContextChip[];
}

/** Состояние, которое dispatch читает и меняет. */
export interface ChatSendState {
  error: Ref<string>;
  contextStates: Ref<Record<string, "summarizing" | "error" | undefined>>;
  activeSession: Ref<Session | undefined>;
  activeSessionId: Ref<string | null>;
  sessions: Ref<Session[]>;
  agents: Ref<Agent[]>;
  agentId: Ref<string>;
  activeProjectId: Ref<string | null>;
  privacySendTypes: Ref<ReadonlySet<FindingType> | null>;
  pendingTokenSendAck: () => boolean;
  clearPendingTokenSendAck: () => void;
}

/** Действия из соседних доменов. */
export interface ChatSendActions {
  t: TranslateFn;
  isTokenSession: (session?: Session | null) => boolean;
  tokensReady: () => boolean;
  loadTokens: () => Promise<unknown>;
  fixOutgoing: (
    text: string,
    sessionId: string | null,
    types: ReadonlySet<FindingType> | null,
  ) => Promise<{ ok: boolean; text: string }>;
  withinLimit: (agent: Agent) => Promise<boolean>;
  createSession: (agentId: string, title: string, projectId?: string) => Promise<Session>;
  claimPendingTokens: (sessionId: string) => Promise<void>;
  applyPendingTokenMode: (sessionId: string, agent?: Agent | null) => Promise<void>;
  ackTokenSend: (sessionId: string) => Promise<void>;
  loadMessages: (sessionId: string) => Promise<unknown>;
  getAgentKey: (agent: Agent) => Promise<string>;
  showNotice: (text: string, ttl?: number) => void;
  appendMessage: (
    sessionId: string,
    role: MessageRole,
    content: string,
    kind?: MessageKind,
    attachments?: MessageAttachment[],
  ) => Promise<Message>;
  removeMessage: (message: Message) => Promise<void>;
  listMessages: (sessionId: string) => Promise<Message[]>;
  messages: Ref<Message[]>;
  visibleHistory: (messages: Message[]) => Message[];
  historyFor: (messages: Message[]) => Message[];
  storedContent: (text: string, session?: Session | null) => string;
  keepForms: (messageId: string, forms: readonly string[]) => void;
  collectAutoTokens: (sessionId: string) => Promise<void> | void;
  exchange: (
    session: Session,
    agent: Agent,
    text: string,
    media: string[],
    history: Message[],
  ) => Promise<void>;
  /** Поле ввода держит забранную из истории реплику — её надо отпустить. */
  lifted: Ref<{ message: Message } | null>;
}

export interface ChatSendDeps extends ChatSendState, ChatSendActions {}

/** Заголовок нового диалога — первая строка реплики. */
function sessionTitle(text: string, t: TranslateFn): string {
  const line = (text || "").split("\n")[0].slice(0, 60).trim();
  return line || t("chat.newDialogTitle");
}

function attachmentsOf(payload: ComposerPayload): MessageAttachment[] {
  return [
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
}

export function useChatSend(deps: ChatSendDeps) {
  const {
    error,
    contextStates,
    activeSession,
    activeSessionId,
    sessions,
    agents,
    agentId,
    activeProjectId,
    privacySendTypes,
    pendingTokenSendAck,
    clearPendingTokenSendAck,
  } = deps;

  /**
   * Кому уходит реплика: диалог выбираем строго — у реплики из очереди он свой,
   * и если его уже нет, в открытый чужой диалог она не переезжает.
   */
  function pickSession(sessionId?: string): Session | undefined {
    return sessionId === undefined
      ? activeSession.value
      : sessions.value.find((s) => s.id === sessionId);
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
    let session = pickSession(sessionId);
    const targetAgentId = session?.agentId || agentId.value;
    const agent = agents.value.find((a) => a.id === targetAgentId);
    if (!agent) {
      error.value = deps.t("chat.error.chooseAgent");
      return false;
    }
    if (!agent.sealedKey) {
      error.value = deps.t("chat.error.noKey");
      return false;
    }
    // Справочник подстановок должен быть прочитан: иначе нельзя гарантировать,
    // что настоящие значения не уйдут агенту. Не прочитан — не отправляем.
    if (!deps.tokensReady()) {
      await deps.loadTokens().catch(() => undefined);
      if (!deps.tokensReady()) {
        error.value = deps.t("chat.tokenGuard");
        return false;
      }
    }
    if (!(await deps.withinLimit(agent))) return false;

    // M7: всё, что детектор видит в реплике, уходит токенами. Делаем это до
    // создания диалога — иначе сумма попадёт ещё и в заголовок.
    if (deps.isTokenSession(session)) {
      const fixed = await deps.fixOutgoing(text, session?.id ?? null, privacySendTypes.value);
      if (!fixed.ok) return false;
      text = fixed.text;
    }

    if (!session) {
      if (sessionId !== undefined) {
        error.value = deps.t("chat.error.noSession");
        return false;
      }
      session = await deps.createSession(
        agent.id,
        sessionTitle(text, deps.t),
        activeProjectId.value ?? undefined,
      );
      // Намерение защищённого режима переносим в запись до первой записи истории.
      await deps.claimPendingTokens(session.id);
      await deps.applyPendingTokenMode(session.id, agent);
      // Подтверждение отправки, данное на экране нового диалога, тоже переносим.
      if (pendingTokenSendAck()) {
        await deps.ackTokenSend(session.id);
        clearPendingTokenSendAck();
      }
      // Экран «Нового диалога» остаётся тем же — просто открываем созданную запись.
      if (activeSessionId.value === null) {
        await deps.loadMessages(session.id);
      }
    }

    // Контекст из других диалогов собираем до подстановки токенов: саммари
    // считает тот же агент, а в защищённом режиме контекст тоже идёт токенами.
    let contextParts: Awaited<ReturnType<typeof resolveContext>>["parts"] = [];
    if (payload.context && payload.context.length > 0) {
      const contextKey = await deps.getAgentKey(agent);
      const resolved = await resolveContext([...payload.context], {
        agent,
        apiKey: contextKey,
        peers: agents.value,
        openKey: deps.getAgentKey,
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
        deps.showNotice(deps.t("chat.ctx.errorChip", { name: first.title }), 6000);
      }
    }

    // Агент получает только токены, настоящие значения остаются на устройстве.
    // Полный текст документов тоже уходит агенту — через ту же подстановку.
    const outgoing = documentsToMessage(
      forAgent(withContext(text, contextParts), { agent, sessionId: session.id }),
      payload.docs.map((doc) => ({
        ...doc,
        text: forAgent(doc.text, { agent, sessionId: session.id }),
      })),
    );

    if (persist) {
      const stored = await deps.appendMessage(
        session.id,
        "user",
        deps.storedContent(text, session),
        undefined,
        attachmentsOf(payload),
      );
      // Реплику заберут обратно в поле — формы вхождений должны дождаться.
      if (payload.forms && payload.forms.length > 0) deps.keepForms(stored.id, payload.forms);
    }
    // Токены, которых нет ни в истории, ни в черновике, больше не нужны.
    void deps.collectAutoTokens(session.id);
    // Прежняя реплика из поля ввода больше не нужна: в контекст пойдёт новая.
    if (replace) {
      if (deps.lifted.value?.message.id === replace.id) deps.lifted.value = null;
      await deps.removeMessage(replace);
    }

    const visible = session.id === activeSessionId.value;
    const history = deps
      .visibleHistory(visible ? deps.messages.value : await deps.listMessages(session.id))
      .filter((m) => m.id !== replace?.id);

    await deps.exchange(
      session,
      agent,
      outgoing,
      payload.images.map((img) => img.dataUrl),
      deps.historyFor(history),
    );
    return true;
  }

  return { dispatch };
}
