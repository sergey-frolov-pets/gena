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
import { documentsToMessage, documentToUploads, type DocumentUpload } from "@/domain/documents";
import type { ContextChip, ContextPart } from "@/lib/context/context-bridge";
import { resolveContext, withContext } from "@/lib/context/context-resolve";
import { mergeProjectPreamble } from "@/lib/project/project-preamble";
import { forAgent } from "@/lib/tokens/outgoing";
import { documentForAgent, uncheckableFiles } from "@/lib/tokens/safe-document";
import { AUTONOMOUS_TURN_LIMIT } from "@/domain/messenger/autonomous";
import type { Agent, Message, MessageAttachment, Session } from "@/storage/types";
import type { PreparedImage } from "@/domain/images";
import type { PreparedDocument } from "@/domain/documents";
import type { MessageKind, MessageRole } from "@/storage/types";

/** Что уходит в агента: текст, картинки, документы и соседние диалоги. */
export interface ComposerPayload {
  text: string;
  images: PreparedImage[];
  docs: PreparedDocument[];
  forms?: string[];
  context?: ContextChip[];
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
  pendingTokenSendAck: () => boolean;
  clearPendingTokenSendAck: () => void;
}

/** Действия из соседних доменов. */
export interface ChatSendActions {
  t: TranslateFn;
  isTokenSession: (session?: Session | null) => boolean;
  tokensReady: () => boolean;
  loadTokens: () => Promise<unknown>;
  fixOutgoing: (text: string, sessionId: string | null) => Promise<{ ok: boolean; text: string }>;
  withinLimit: (agent: Agent) => Promise<boolean>;
  /** Текст следующего самостоятельного хода. Нет текста — агент останавливается. */
  continueAutonomous?: (agent: Agent, sessionId: string) => Promise<string | null>;
  createSession: (agentId: string, title: string, projectId?: string) => Promise<Session>;
  claimPendingTokens: (sessionId: string) => Promise<void>;
  applyPendingTokenMode: (sessionId: string, agent?: Agent | null) => Promise<void>;
  ackTokenSend: (sessionId: string) => Promise<void>;
  loadMessages: (sessionId: string) => Promise<unknown>;
  getAgentKey: (agent: Agent) => Promise<string>;
  showNotice: (text: string, ttl?: number) => void;
  /**
   * Преамбула проекта для первого хода: контекст / саммари / беклог.
   * Пустой список — подставлять нечего. storage зовёт вызывающий.
   */
  projectPreamble: (projectId: string | null | undefined) => Promise<ContextPart[]>;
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
    attachments: DocumentUpload[],
  ) => Promise<void>;
  /** Поле ввода держит забранную из истории реплику — её надо отпустить. */
  lifted: Ref<{ message: Message } | null>;
}

/** Реплика, ждущая ответа агента: живёт в очереди и переживает переключение. */
export interface SendQueueItem extends ComposerPayload {
  id: string;
  /** false — текст уже поправлен в истории, дублировать сообщение не нужно. */
  persist: boolean;
  /** Диалог, в который реплика была написана. */
  sessionId?: string;
  at: number;
}

/** Очередь и слоты: сколько ходов идёт и кому отдать следующую реплику. */
export interface ChatSendOutbox {
  queue: Ref<SendQueueItem[]>;
  /** Реплики «отправить сейчас»: уходят сразу после текущего хода. */
  immediate: Ref<Record<string, SendQueueItem>>;
  startQueued: (item: SendQueueItem) => void;
  stopTurn: (sessionId: string) => void;
  isBusySession: (sessionId: string) => boolean;
  liveTurnCount: () => number;
  /** Потолок одновременных ходов — читается на каждой отправке. */
  turnLimit: () => number;
  newId: (prefix: string) => string;
  startSession: (text: string) => Promise<string | undefined>;
}

export interface ChatSendDeps extends ChatSendState, ChatSendActions, ChatSendOutbox {
  notice: Ref<string>;
  activeAgent: Ref<Agent | undefined>;
  /** Первая отправка в защищённом диалоге ждёт подтверждения. */
  pendingTokenSend: Ref<boolean>;
  takeComposer: () => ComposerPayload | null;
  /** Вернуть в поле то, что не ушло, не стирая набранное за это время. */
  restoreComposer: (payload: ComposerPayload, sessionId: string | null) => void;
  dropLifted: () => Promise<void>;
  showTokenText: (text: string, saved?: readonly string[] | null) => void;
  keptForms: (messageId: string) => readonly string[] | null | undefined;
  describeError: (e: unknown, t: TranslateFn) => string;
}

/** Заголовок нового диалога — первая строка реплики. */
function sessionTitle(text: string, t: TranslateFn): string {
  const line = (text || "").split("\n")[0].slice(0, 60).trim();
  return line || t("chat.newDialogTitle");
}

/** Вложения реплики в том виде, в каком их хранит лента. */
export function attachmentsOf(payload: ComposerPayload): MessageAttachment[] {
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
    // Вью проверяет это до очистки поля; здесь — для очереди и прочих путей.
    const protectedMode = deps.isTokenSession(session);
    if (protectedMode) {
      const files = uncheckableFiles(payload.images, payload.docs, deps.t("chat.uncheckableImages"));
      if (files.length > 0) {
        error.value = deps.t("chat.uncheckableFiles", { files: files.join(", ") });
        return false;
      }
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

    // Маскирование open-находок — только из модалки send (hideAndSend).
    // Здесь молча не трогаем текст: ChatView либо уже спрятал, либо шлёт как есть.
    if (deps.isTokenSession(session)) {
      const fixed = await deps.fixOutgoing(text, session?.id ?? null);
      if (!fixed.ok) return false;
      text = fixed.text;
    }

    /** Первый ход диалога: ещё нет истории (или только что создали запись). */
    let firstTurn = false;
    if (!session) {
      if (sessionId !== undefined) {
        error.value = deps.t("chat.error.noSession");
        return false;
      }
      session = await deps.createSession(
        agent.id,
        // Заголовок виден в списке и уходит на сервер вместе с диалогом.
        sessionTitle(protectedMode ? forAgent(text) : text, deps.t),
        activeProjectId.value ?? undefined,
      );
      firstTurn = true;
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
    } else if (!replace && (session.messageCount ?? 0) === 0) {
      firstTurn = true;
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
    // В первый ход нового диалога проекта — контекст / саммари / беклог по настройкам.
    if (firstTurn && session.projectId) {
      const preamble = await deps.projectPreamble(session.projectId);
      contextParts = mergeProjectPreamble(preamble, contextParts);
    }

    // Агент получает только токены, настоящие значения остаются на устройстве.
    // Документы — и текст, и сам файл — уходят через ту же подстановку.
    const exit = { agent, sessionId: session.id };
    const docs = await Promise.all(
      payload.docs.map((doc) => documentForAgent(doc, { ...exit, protectedMode })),
    );
    // Контекст закрываем до сборки: длинный обрезается, и половину значения
    // на краю подстановка уже не узнает.
    const safeParts = contextParts.map((part) => ({
      ...part,
      title: forAgent(part.title, { sessionId: session?.id }),
      body: forAgent(part.body, { sessionId: session?.id }),
    }));
    const outgoing = documentsToMessage(forAgent(withContext(text, safeParts), exit), docs);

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

    // Файлы-вложения кодируем в base64 и шлём отдельным полем `attachments`.
    // Большой файл нарезается на части — они раскладываются в плоский список.
    const uploads = (await Promise.all(docs.map(documentToUploads))).flat();

    await deps.exchange(
      session,
      agent,
      outgoing,
      payload.images.map((img) => img.dataUrl),
      deps.historyFor(history),
      uploads,
    );
    await continueAutonomousTurns(session, agent);
    return true;
  }

  /** Самостоятельные ходы после ответа. Каждый ход снова проходит потолок и forAgent. */
  async function continueAutonomousTurns(session: Session, agent: Agent): Promise<void> {
    if (!deps.continueAutonomous) return;
    for (let turn = 0; turn < AUTONOMOUS_TURN_LIMIT; turn++) {
      const prompt = await deps.continueAutonomous(agent, session.id);
      if (!prompt) return;
      if (!(await deps.withinLimit(agent))) return;
      const stored = deps.storedContent(prompt, session);
      await deps.appendMessage(session.id, "user", stored);
      const visible = session.id === activeSessionId.value;
      const nextHistory = deps.visibleHistory(visible ? deps.messages.value : await deps.listMessages(session.id));
      await deps.exchange(
        session,
        agent,
        forAgent(prompt, { agent, sessionId: session.id }),
        [],
        deps.historyFor(nextHistory),
        [],
      );
    }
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
    const sessionId = targetSessionId ?? activeSessionId.value ?? (await deps.startSession(payload.text));
    // Очередь лежит в IndexedDB: в защищённом режиме текст кладём токенами.
    const target = sessions.value.find((s) => s.id === sessionId);
    deps.queue.value = [
      ...deps.queue.value,
      {
        id: deps.newId("q"),
        persist,
        sessionId,
        at: Date.now(),
        ...payload,
        text: deps.storedContent(payload.text, target),
      },
    ];
  }

  /** Ход уже идёт или слоты заняты — реплика ждёт в очереди своего диалога. */
  function mustWait(sessionId: string | null): boolean {
    return (
      Boolean(sessionId && deps.isBusySession(sessionId)) ||
      deps.liveTurnCount() >= deps.turnLimit()
    );
  }

  /** Отправить в указанный диалог или поставить в его очередь, если он занят. */
  async function dispatchOrQueue(
    payload: ComposerPayload,
    persist: boolean,
    sessionId: string,
  ): Promise<boolean> {
    if (!mustWait(sessionId)) return dispatch(payload, persist, sessionId);
    await enqueue(payload, persist, sessionId);
    return true;
  }

  /**
   * Отправить из поля ввода. Пустое поле не проверяем и не чистим: если
   * отправлять некуда, текст остаётся на месте — его не должно терять.
   */
  async function send(): Promise<void> {
    error.value = "";
    deps.notice.value = "";
    if (!deps.activeAgent.value) {
      error.value = deps.t("chat.error.chooseAgent");
      return;
    }
    const session = activeSession.value;
    // Первая отправка в защищённом диалоге — обязательное подтверждение;
    // у нового диалога режим уже включён намерением.
    if ((session ? deps.isTokenSession(session) : deps.isTokenSession(null)) && !session?.tokenSendAck) {
      deps.pendingTokenSend.value = true;
      return;
    }
    await sendNow();
  }

  async function sendNow(): Promise<void> {
    const payload = deps.takeComposer();
    if (!payload) return;
    // Реплика, забранная в поле ввода: её заменит новое сообщение.
    const replace =
      deps.lifted.value && deps.lifted.value.message.sessionId === activeSessionId.value
        ? deps.lifted.value.message
        : undefined;
    const targetId = activeSessionId.value;
    if (mustWait(targetId)) {
      await deps.dropLifted();
      await enqueue(payload);
      return;
    }
    try {
      const sent = await dispatch(payload, true, undefined, replace);
      // Не ушло (нет ключа, лимит) — текст возвращаем в поле, реплика ждёт отмены.
      if (!sent && replace) deps.showTokenText(replace.content, deps.keptForms(replace.id));
      else if (!sent) deps.restoreComposer(payload, targetId);
    } catch (e) {
      error.value = deps.describeError(e, deps.t);
    }
  }

  /** Отправить реплику из очереди немедленно: текущий ход прерывается. */
  function sendQueuedNow(id: string): void {
    const item = deps.queue.value.find((q) => q.id === id);
    if (!item) return;
    deps.queue.value = deps.queue.value.filter((q) => q.id !== id);
    const key = item.sessionId ?? activeSessionId.value;
    // Диалог свободен — реплика уходит сразу, чужие ходы её не ждут.
    if (!key || !deps.isBusySession(key)) {
      deps.startQueued(item);
      return;
    }
    deps.immediate.value = { ...deps.immediate.value, [key]: item };
    deps.stopTurn(key);
  }

  function removeQueued(id: string): void {
    deps.queue.value = deps.queue.value.filter((q) => q.id !== id);
  }

  return { dispatch, dispatchOrQueue, enqueue, send, sendNow, sendQueuedNow, removeQueued };
}
