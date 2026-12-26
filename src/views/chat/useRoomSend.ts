/**
 * Отправка из комнаты людей и канала.
 *
 * Здесь решается, кому адресована реплика: людям, модели или и тем и другим.
 * Обычный диалог с агентом проходит насквозь — в `useChatSend`.
 */
import type { Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { preparePersonMessage } from "@/application/person-message";
import { MAX_DOCUMENT_BYTES, type PreparedDocument } from "@/domain/documents";
import {
  nextQueueSpeaker,
  parseWorkflowScript,
  type ChannelRoleSeat,
  type RoleDelegate,
} from "@/domain/messenger/channel-roles";
import { addressedModel, mentionedModel, type MentionTarget } from "@/domain/messenger/mentions";
import type { ServerPersonMessage } from "@/lib/server/gena-server";
import type { Agent, Message, MessageAttachment, Session } from "@/storage/types";
import { attachmentsOf, type ChatSendActions, type ComposerPayload } from "@/views/chat/useChatSend";

/** Где пишут: заполнено то, что относится к открытой комнате. */
export interface RoomPlace {
  peopleRoom?: { placeId: string; roomId: string } | null;
  channelGate?: { engage: { memberId: string }[] } | null;
  channelWorkflow?: {
    seats: ChannelRoleSeat[];
    delegates: RoleDelegate[];
    script: string;
  } | null;
  roomModelIds?: string[] | null;
}

/** Нарезка больших файлов, на которую нужно согласие. */
export interface ChunkRequest {
  name: string;
  size: number;
  parts: number;
  count: number;
}

export interface RoomSendDeps {
  /** Пропсы комнаты: читаются на каждой отправке. */
  room: RoomPlace;
  draft: Ref<string>;
  error: Ref<string>;
  activeSession: Ref<Session | undefined>;
  agentId: Ref<string>;
  agents: Ref<Agent[]>;
  messages: Ref<Message[]>;
  pendingDocs: Ref<PreparedDocument[]>;
  mentionTargets: () => MentionTarget[];
  closeMention: () => void;
  chooseAgent: (id: string) => Promise<void>;
  /** Клиент сервера этого места; null — место не подключено. */
  peopleClient: () => Promise<{
    postPersonMessage: (roomId: string, content: string) => Promise<ServerPersonMessage>;
  } | null>;
  rememberPersonMessage: (
    sessionId: string,
    content: string,
    remoteId: string,
    authorName: string,
    createdAt: number,
    attachments: MessageAttachment[],
  ) => Promise<void>;
  appendMessage: ChatSendActions["appendMessage"];
  storedContent: ChatSendActions["storedContent"];
  keepForms: ChatSendActions["keepForms"];
  takeComposer: () => ComposerPayload | null;
  /** Вернуть в поле то, что не ушло, не стирая набранное за это время. */
  restoreComposer: (payload: ComposerPayload, sessionId: string | null) => void;
  /** Реплика, забранная из ленты на правку. */
  lifted: Ref<{ message: Message } | null>;
  dropLifted: () => Promise<void>;
  dispatchOrQueue: (payload: ComposerPayload, persist: boolean, sessionId: string) => Promise<boolean>;
  describeError: (e: unknown, t: TranslateFn) => string;
  /** Обычная отправка агенту (`useChatSend.sendNow`). */
  sendToAgent: () => Promise<void>;
  /** Спросить согласие на нарезку большого файла. */
  confirmChunks: (request: ChunkRequest) => Promise<boolean>;
  t: TranslateFn;
}

export function useRoomSend(deps: RoomSendDeps) {
  const { room, draft, error, activeSession, agentId, agents, messages, pendingDocs, lifted, t } = deps;

  /**
   * Отправить, если реплика не для обычного хода агента; false — для него.
   *
   * Комната людей и канал: без @ модель не зовётся, если их несколько.
   * Единственная модель или агент получает сообщение и без @.
   */
  async function sendWithoutModel(): Promise<boolean> {
    const text = draft.value;
    const allowed = room.channelGate
      ? new Set(room.channelGate.engage.map((entry) => entry.memberId))
      : room.roomModelIds
        ? new Set(room.roomModelIds)
        : null;
    const called = room.peopleRoom || room.channelGate
      ? addressedModel(text, deps.mentionTargets(), allowed)
      : mentionedModel(text, deps.mentionTargets(), allowed);
    if (called) {
      if (agentId.value !== called.id) await deps.chooseAgent(called.id);
      if (!room.peopleRoom) return false;
    } else if (!room.peopleRoom && !room.channelGate) {
      return false;
    } else if (room.channelWorkflow?.script) {
      const script = parseWorkflowScript(room.channelWorkflow.script);
      const turns = messages.value.filter((item) => item.role === "assistant").length;
      const speaker = nextQueueSpeaker(script, room.channelWorkflow.seats, room.channelWorkflow.delegates, turns);
      if (speaker && agents.value.some((agent) => agent.id === speaker)) {
        if (agentId.value !== speaker) await deps.chooseAgent(speaker);
        return false;
      }
    }

    const session = activeSession.value;
    if (!session) {
      error.value = t("chat.error.noSession");
      return true;
    }
    if (room.peopleRoom) await sendToPeople(room.peopleRoom, session, called !== null);
    else await postToChannel(session);
    return true;
  }

  /** Канал без вызова модели: реплика целиком остаётся в ленте. */
  async function postToChannel(session: Session): Promise<void> {
    const payload = deps.takeComposer();
    if (!payload) return;
    deps.closeMention();
    // Контекст нужен только модели — чипы ждут следующего обращения к ней.
    deps.restoreComposer({ text: "", images: [], docs: [], context: payload.context }, session.id);
    const stored = await deps.appendMessage(
      session.id,
      "user",
      deps.storedContent(payload.text, session),
      undefined,
      attachmentsOf(payload),
    );
    if (payload.forms?.length) deps.keepForms(stored.id, payload.forms);
    if (lifted.value?.message.sessionId === session.id) await deps.dropLifted();
  }

  /** Комната людей: сначала сообщение людям, потом, если позвали, ход модели. */
  async function sendToPeople(
    place: { placeId: string; roomId: string },
    session: Session,
    withModel: boolean,
  ): Promise<void> {
    if (!preparePersonMessage(place.placeId, draft.value).ok) {
      error.value = t("messenger.peopleSendFailed");
      return;
    }
    if (withModel && !(await confirmLargeDocs())) return;
    const prepared = preparePersonMessage(place.placeId, draft.value);
    // Поле освобождаем сразу: набранное во время отправки и ответа — уже новая реплика.
    const taken = deps.takeComposer();
    if (!prepared.ok || !taken) return;
    deps.closeMention();
    // Людям уходит ровно набранное, без приведения токенов к канону.
    const payload: ComposerPayload = { ...taken, text: prepared.text };
    const extras: ComposerPayload = { ...payload, text: "", forms: [] };
    // Сервер места принимает только текст. Без модели вложения отдать некому —
    // оставляем их в поле, а не делаем вид, что они ушли.
    if (!withModel) deps.restoreComposer(extras, session.id);

    try {
      const client = await deps.peopleClient();
      if (!client) throw new Error("place is not connected");
      const saved = await client.postPersonMessage(place.roomId, prepared.text);
      await deps.rememberPersonMessage(
        session.id,
        prepared.text,
        saved.id,
        saved.authorName,
        saved.createdAt,
        withModel ? attachmentsOf(payload) : [],
      );
    } catch {
      error.value = t("messenger.peopleSendFailed");
      deps.restoreComposer(
        withModel ? payload : { text: payload.text, images: [], docs: [], forms: payload.forms },
        session.id,
      );
      return;
    }
    // Отправленное людям с сервера не убрать: прежняя реплика возвращается в ленту.
    if (lifted.value?.message.sessionId === session.id) lifted.value = null;
    if (!withModel) return;

    try {
      const sent = await deps.dispatchOrQueue(payload, false, session.id);
      // Текст люди уже получили; возвращаем только то, что не дошло до модели.
      if (!sent) deps.restoreComposer(extras, session.id);
    } catch (e) {
      error.value = deps.describeError(e, t);
    }
  }

  /** Большой файл: сначала согласие на нарезку, потом отправка. */
  async function confirmLargeDocs(): Promise<boolean> {
    const largeDocs = pendingDocs.value.filter((doc) => doc.large);
    if (largeDocs.length === 0) return true;
    return deps.confirmChunks({
      name: largeDocs[0].name,
      size: largeDocs.reduce((sum, doc) => sum + doc.bytes, 0),
      parts: largeDocs.reduce((sum, doc) => sum + Math.ceil(doc.bytes / MAX_DOCUMENT_BYTES), 0),
      count: largeDocs.length,
    });
  }

  /** Отправить из поля ввода: людям, в канал или агенту. */
  async function deliver(): Promise<void> {
    if (await sendWithoutModel()) return;
    if (await confirmLargeDocs()) await deps.sendToAgent();
  }

  return { deliver };
}
