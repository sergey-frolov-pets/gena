import { type Ref } from "vue";
import { isAnswerlessTurn } from "@/domain/message";
import type { Agent, Message, MessageAttachment, Session } from "@/storage/types";
import type { AgentResponse, ListenRequest, TransportAttachment } from "@/lib/agent/agent-client";
import type { TranslateFn } from "@/i18n/types";
import type { LiveTurn } from "@/composables/useLiveTurns";

/** Окно одного пассивного подключения. */
export const RESUME_LISTEN_MS = 8_000;

/** Пока сервер подаёт признаки жизни, ждём ответ до этого предела. */
export const RESUME_LISTEN_MAX_MS = 3 * 60_000;

/** Итог одного окна прослушивания сессии. */
export type ListenOutcome = "answered" | "alive" | "silent";

/** Всё, что прослушивание трогает снаружи: свой только AbortController. */
export interface TurnListenDeps {
  activeSessionId: Ref<string | null>;
  autoSpeak: Ref<boolean>;
  t: TranslateFn;
  /** Запрос к транспорту: подменяется в тестах. */
  listen: (agent: Agent, key: string, request: ListenRequest) => Promise<AgentResponse>;
  getAgentKey: (agent: Agent) => Promise<string>;
  patchTurn: (sessionId: string, patch: Partial<LiveTurn>) => void;
  appendStream: (sessionId: string, chunk: string) => void;
  appendMessage: (
    sessionId: string,
    role: Message["role"],
    content: string,
    kind?: Message["kind"],
    attachments?: MessageAttachment[],
    elapsedMs?: number,
    serverId?: string,
    responderId?: string,
    model?: string,
    usage?: unknown,
  ) => Promise<Message>;
  removeMessageByServerId: (sessionId: string, serverId: string) => Promise<unknown>;
  storedContent: (text: string, session?: Session | null) => string;
  spokenContent: (text: string, messageId?: string) => string;
  showNotice: (text: string, ms?: number) => void;
  collectIncoming: (
    agent: Agent,
    key: string,
    attachments: TransportAttachment[],
  ) => Promise<MessageAttachment[]>;
  recordCall: (agentId: string) => Promise<unknown>;
  refreshUsage: () => Promise<unknown>;
  speak: (messageId: string, text: string) => void;
}

export function useTurnListen(deps: TurnListenDeps) {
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
    const key = await deps.getAgentKey(agent);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), windowMs);
    let heard = false;
    /** Был ли именно текст ответа: мысли и карточки инструментов ответом не считаются. */
    let heardText = false;
    /** Сервер ответил на `turn.resume`: знаем, идёт ли ход на самом деле. */
    const resumeState: { value: { active: boolean; frames: number } | null } = { value: null };
    const shown = () => session.id === deps.activeSessionId.value;
    try {
      const response = await deps.listen(agent, key, {
        sessionId: session.id,
        history,
        signal: controller.signal,
        since,
        events: {
          onTyping: (on) => {
            heard = true;
            deps.patchTurn(session.id, { typing: on });
          },
          onDelta: (_id, chunk) => {
            heard = true;
            heardText = true;
            deps.appendStream(session.id, chunk);
          },
          onMessage: async (m) => {
            heard = true;
            if (m.kind === undefined || m.kind === "text") heardText = true;
            await deps.appendMessage(
              session.id,
              "assistant",
              deps.storedContent(m.content, session),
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
            await deps.removeMessageByServerId(session.id, id);
          },
          onNotice: (text) => {
            heard = true;
            if (shown()) deps.showNotice(text);
          },
          onLinkState: (state) => {
            // Догон после перезагрузки — не тот случай, когда нужна плашка:
            // «Связь восстановлена» здесь всплывала бы второй раз поверх хода.
            if (!shown() || passive) return;
            if (state === "restored") {
              deps.showNotice(deps.t("chat.link.restored"), 4_000);
            } else {
              deps.showNotice(deps.t("chat.link.reconnecting"), 30_000);
            }
          },
          onTurnState: (state) => {
            resumeState.value = state;
            if (state.active || state.frames > 0) heard = true;
          },
        },
      });
      // Пустой ответ после догона — не «ответ», а оборванный ход: пусть
      // вызывающий повторит реплику, иначе человек увидит тишину.
      if (isAnswerlessTurn(response.reply, heardText, response.attachments?.length)) return "silent";
      const incoming = await deps.collectIncoming(agent, key, response.attachments ?? []);
      // Догон вернул ответ, который уже лежит в истории (тот же `serverId`):
      // не добавляем второй раз и не озвучиваем повторно.
      if (response.serverId && history.some((m) => m.serverId === response.serverId)) {
        return "answered";
      }
      // Догоняем ход, начатый до перезапуска: длительность считаем от последней реплики.
      const requestAt = [...history].reverse().find((m) => m.role === "user")?.createdAt;
      const reply = await deps.appendMessage(
        session.id,
        "assistant",
        deps.storedContent(response.reply, session),
        undefined,
        incoming,
        requestAt ? Date.now() - requestAt : undefined,
        response.serverId,
        agent.id,
        response.model,
        response.usage,
      );
      // Ход на сервере всё-таки состоялся — засчитываем вызов.
      await deps.recordCall(agent.id);
      await deps.refreshUsage();
      if (deps.autoSpeak.value && response.reply.trim() && shown()) {
        deps.speak(reply.id, deps.spokenContent(response.reply, reply.id));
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
      deps.patchTurn(session.id, { typing: false, streaming: "" });
    }
  }

  return { listenTurn };
}
