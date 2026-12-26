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
import type { Agent, Message, Session } from "@/storage/types";
import type { ChatSendActions, ComposerPayload } from "@/views/chat/useChatSend";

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
    createdAt?: number,
  ) => Promise<void>;
  appendMessage: ChatSendActions["appendMessage"];
  storedContent: ChatSendActions["storedContent"];
  dispatch: (payload: ComposerPayload, persist: boolean) => Promise<boolean>;
  /** Обычная отправка агенту (`useChatSend.sendNow`). */
  sendToAgent: () => Promise<void>;
  /** Спросить согласие на нарезку большого файла. */
  confirmChunks: (request: ChunkRequest) => Promise<boolean>;
  t: TranslateFn;
}

export function useRoomSend(deps: RoomSendDeps) {
  const { room, draft, error, activeSession, agentId, agents, messages, pendingDocs, t } = deps;

  /**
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
    } else if (!called && room.channelWorkflow?.script) {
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

    if (room.peopleRoom) {
      const prepared = preparePersonMessage(room.peopleRoom.placeId, text);
      if (!prepared.ok) {
        error.value = t("messenger.peopleSendFailed");
        return true;
      }
      const client = await deps.peopleClient();
      if (!client) {
        error.value = t("messenger.peopleSendFailed");
        return true;
      }
      try {
        const saved = await client.postPersonMessage(room.peopleRoom.roomId, prepared.text);
        await deps.rememberPersonMessage(session.id, prepared.text, saved.id, saved.authorName, saved.createdAt);
      } catch {
        error.value = t("messenger.peopleSendFailed");
        return true;
      }
    } else if (!called) {
      await deps.appendMessage(session.id, "user", deps.storedContent(text, session));
    }

    if (!called) {
      draft.value = "";
      deps.closeMention();
      return true;
    }

    await deps.dispatch({ text, images: [], docs: [] }, false);
    draft.value = "";
    deps.closeMention();
    return true;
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
