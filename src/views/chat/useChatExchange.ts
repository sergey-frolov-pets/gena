/**
 * Один ход диалога: отправка реплики агенту, приём ответа и его вложений.
 *
 * Раньше это была функция `exchange` в ChatView на 191 строку: она держала
 * шесть чужих доменов сразу — живой ход, ленту, очередь реплик, транспорт,
 * учёт вызовов и озвучку. Порядок шагов в ней важен (запомнить ход до отправки,
 * снять живое облачко до озвучки, раздать очередь после закрытия хода), и
 * проверять его проще в отдельном модуле, чем во вью на 4 700 строк.
 *
 * Транспорт сюда не входит: `sendTurn` приходит снаружи и отдаёт уже собранный
 * ответ вместе с вложениями. Композабл ничего не знает про `agent-client`,
 * IndexedDB и speech — только про то, что ему передали. Поэтому тест гоняет
 * настоящие ветки (успех, обрыв связи, остановка, повтор) на подставных
 * функциях, без моков на полпроекта.
 */
import { nextTick } from "vue";
import type { Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { isAnswerlessTurn } from "@/domain/message";
import { classifyFailure } from "@/domain/turn/failure";
import { idleTurn, stepTurn } from "@/domain/turn/machine";
import { describeError } from "@/lib/app/errors";
import type { LiveTurn } from "@/composables/useLiveTurns";
import type { Agent, Message, MessageAttachment, MessageRole, MessageKind, Session } from "@/storage/types";
import type { DocumentUpload } from "@/domain/documents";

/** Кадр `message` от агента: текст ответа, вид и id на его стороне. */
export interface IncomingFrame {
  content: string;
  kind?: MessageKind;
  id?: string;
}

/** Что транспорт отдаёт по завершённому ходу. */
export interface ExchangeReply {
  reply: string;
  incoming: MessageAttachment[];
  serverId?: string;
  model?: string;
  usage?: unknown;
}

/** Куда транспорт сообщает о ходе: разбор кадров — забота композабла. */
export interface ExchangeEvents {
  typing: (on: boolean) => void;
  delta: (chunk: string) => void;
  message: (frame: IncomingFrame) => void;
  remove: (serverId: string) => void;
  notice: (text: string) => void;
  linkState: (state: string) => void;
}

/** Запрос хода: всё, что нужно транспорту, без вью-состояния. */
export interface ExchangeRequest {
  session: Session;
  agent: Agent;
  text: string;
  media: string[];
  /** Файлы-вложения (base64 data-URL), отправляемые агенту целиком. */
  attachments: DocumentUpload[];
  history: Message[];
  signal: AbortSignal;
  events: ExchangeEvents;
}

/** Ход, который ждёт своей очереди после текущего (тип задаёт вызывающий). */
export interface ChatExchangeDeps<T> {
  // Состояние вью.
  activeSessionId: Ref<string | null>;
  error: Ref<string>;
  lastText: Ref<string>;
  autoSpeak: Ref<boolean>;
  notice: Ref<string>;
  usedToday: Ref<number>;
  /** Поле ввода: после хода вернуть в него фокус. */
  focusComposer: () => { focus: () => void } | null;
  /** Забрать отложенную реплику «отправить сейчас» и убрать её из очереди. */
  takeImmediate: (sessionId: string) => T | undefined;

  // Живой ход.
  turnOf: (sessionId: string | null | undefined) => LiveTurn | undefined;
  openTurn: (sessionId: string) => LiveTurn;
  patchTurn: (sessionId: string, fields: Partial<LiveTurn>) => void;
  closeTurn: (sessionId: string) => void;
  appendStream: (sessionId: string, chunk: string) => void;

  // Лента и хранение.
  appendMessage: (
    sessionId: string,
    role: MessageRole,
    content: string,
    kind?: MessageKind,
    attachments?: MessageAttachment[],
    elapsedMs?: number,
    serverId?: string,
    responderId?: string,
    model?: string,
    usage?: unknown,
  ) => Promise<Message>;
  removeMessageByServerId: (sessionId: string, serverId: string) => Promise<unknown>;

  // Действия соседних доменов.
  sendTurn: (request: ExchangeRequest) => Promise<ExchangeReply>;
  startQueued: (item: T) => void;
  pumpQueue: (skipSessionId?: string) => Promise<void> | void;
  stopDictation: () => void;
  storedContent: (text: string, session?: Session | null) => string;
  spokenContent: (text: string, messageId?: string) => string;
  speak: (messageId: string, text: string) => void;
  isTokenSession: (session?: Session | null) => boolean;
  setSessionError: (sessionId: string, text: string) => void;
  showNotice: (text: string, ttl?: number) => void;
  notifyAnswer: (payload: {
    sessionId: string;
    agentName: string;
    text: string;
    generic: boolean;
  }) => void;
  rememberPendingTurn: (turn: { sessionId: string; text: string; at: number }) => void;
  forgetPendingTurn: (sessionId: string, text: string) => void;
  reportAgentUse: (agent: Agent, session: Session, text: string, model?: string) => void;
  recordCall: (agentId: string) => Promise<unknown> | unknown;
  refreshUsage: () => Promise<void>;
  scheduleLinkRetry: (sessionId: string) => void;
  t: TranslateFn;
}

export function useChatExchange<T>(deps: ChatExchangeDeps<T>) {
  const {
    activeSessionId,
    error,
    lastText,
    autoSpeak,
    notice,
    usedToday,
    focusComposer,
    takeImmediate,
    turnOf,
    openTurn,
    patchTurn,
    closeTurn,
    appendStream,
    appendMessage,
    removeMessageByServerId,
    sendTurn,
    startQueued,
    pumpQueue,
    stopDictation,
    storedContent,
    spokenContent,
    speak,
    isTokenSession,
    setSessionError,
    showNotice,
    notifyAnswer,
    rememberPendingTurn,
    forgetPendingTurn,
    reportAgentUse,
    recordCall,
    refreshUsage,
    scheduleLinkRetry,
    t,
  } = deps;

  /**
   * Ход целиком: от остановки диктовки до раздачи очереди.
   *
   * `allowResend` — право один раз повторить отправку, если на сервере хода не
   * оказалось. Повтор идёт уже с `false`, иначе недоступный агент устроит петлю.
   */
  async function run(
    session: Session,
    agent: Agent,
    text: string,
    media: string[],
    history: Message[],
    attachments: DocumentUpload[] = [],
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
    /**
     * Был ли в кадрах текст ответа. Мысли и карточки инструментов не в счёт:
     * ход, где модель только подумала и умерла, — это ход без ответа.
     */
    let sawText = false;
    const controller = new AbortController();
    patchTurn(session.id, { controller });
    const limit = agent.settings.callLimit;
    // Стрим, ошибки и подсказки — только этого диалога: фоновые не мешают открытому.
    const shown = () => session.id === activeSessionId.value;
    const fail = (reason: string) => {
      if (shown()) error.value = reason;
      else setSessionError(session.id, reason);
    };
    const notify = (reason: string, ttl?: number) => {
      if (shown()) showNotice(reason, ttl);
    };
    if (shown()) error.value = "";
    else setSessionError(session.id, "");

    try {
      const response = await sendTurn({
        session,
        agent,
        text,
        media,
        attachments,
        history,
        signal: controller.signal,
        events: {
          typing: (on) => {
            patchTurn(session.id, { typing: on });
          },
          delta: (chunk) => {
            sawText = true;
            appendStream(session.id, chunk);
          },
          message: (frame) => {
            if (frame.kind === undefined || frame.kind === "text") sawText = true;
            void appendMessage(
              session.id,
              "assistant",
              storedContent(frame.content, session),
              frame.kind,
              undefined,
              Date.now() - startedAt,
              frame.id,
              agent.id,
            );
          },
          remove: (serverId) => {
            void removeMessageByServerId(session.id, serverId);
          },
          notice: (text) => {
            // Служебная плашка сервера: показываем статусом, ответа не ждём молча.
            if (shown()) showNotice(text);
          },
          linkState: (state) => {
            // Обрыв связи в фоне — не ошибка: строка статуса вместо красной плашки.
            if (!shown()) return;
            if (state === "restored") {
              showNotice(t("chat.link.restored"), 4_000);
            } else {
              showNotice(t("chat.link.reconnecting"), 30_000);
            }
          },
        },
      });
      if (isAnswerlessTurn(response.reply, sawText, response.incoming?.length)) {
        // Ход закрылся без текста. Пустой пузырь молчит так же, как зависший
        // экран, поэтому показываем плашку: у неё уже есть кнопка «Повторить».
        failed = true;
        forgetPendingTurn(session.id, pendingText);
        fail(t("chat.error.noAnswer"));
        return;
      }
      const reply = await appendMessage(
        session.id,
        "assistant",
        storedContent(response.reply, session),
        undefined,
        response.incoming,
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
      // Тост: тело — начало ответа, в защищённом режиме — только общая фраза.
      notifyAnswer({
        sessionId: session.id,
        agentName: agent.name,
        text: response.reply,
        generic: isTokenSession(session),
      });
      // Успешный запрос: только теперь факт использования уходит в отчёт.
      // Упавший, отменённый или оборванный запрос сюда не доходит.
      reportAgentUse(agent, session, text, response.model);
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
      // Что делать с ошибкой — решает домен; вью только рисует решение.
      const verdict = classifyFailure(e, {
        aborted: controller.signal.aborted,
        stoppedByUser: turnOf(session.id)?.stoppedByUser === true,
        allowResend,
      });
      if (!verdict.keepPending) forgetPendingTurn(session.id, pendingText);
      if (verdict.action === "resend") {
        resend = true;
        fail("");
        notify(t("chat.link.resend"), 8_000);
      } else if (verdict.action === "stopped") {
        fail("");
        notify(t("chat.stopped"));
      } else if (verdict.action === "link_lost") {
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
      if (session.id === activeSessionId.value) focusComposer()?.focus();
      if (resend) {
        // Повтор идёт с тем же текстом, но уже без права на ещё один повтор.
        void run(session, agent, text, media, history, attachments, false);
        return;
      }
      // «Отправить сейчас» важнее ошибки; иначе тянем следующую реплику этого диалога.
      const next = takeImmediate(session.id);
      if (next !== undefined) startQueued(next);
      // Освободился слот — отдаём очередь тем диалогам, что ждут.
      // Упавший диалог сразу не переспрашиваем: очередь других важнее.
      void pumpQueue(failed ? session.id : undefined);
    }
  }

  return { run };
}
