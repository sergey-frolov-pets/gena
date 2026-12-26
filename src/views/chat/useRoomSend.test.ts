/**
 * Отправка из комнаты людей и канала — вместе с настоящими `useChatSend` и
 * `useComposerPayload`. Подставные только края: сервер места, история и ход
 * агента. Так видно именно то, что терялось на стыке: вложения, набранный во
 * время ответа текст и содержимое поля при отказе.
 */
import { computed, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreparedDocument } from "@/domain/documents";
import type { PreparedImage } from "@/domain/images";
import type { MentionTarget } from "@/domain/messenger/mentions";
import type { ContextChip } from "@/lib/context/context-bridge";
import type { ServerPersonMessage } from "@/lib/server/gena-server";
import type { Agent, Message, Session } from "@/storage/types";
import { useChatSend, type ChatSendDeps, type SendQueueItem } from "./useChatSend";
import { useComposerPayload } from "./useComposerPayload";
import { useRoomSend, type RoomPlace } from "./useRoomSend";

vi.mock("@/lib/tokens/outgoing", () => ({ forAgent: (text: string) => text }));

const PEOPLE: RoomPlace = {
  peopleRoom: { placeId: "place-1", roomId: "room-1" },
  roomModelIds: ["a1", "a2"],
};
const CHANNEL: RoomPlace = {
  channelGate: { engage: [{ memberId: "a1" }, { memberId: "a2" }] },
};

function agent(id: string, name: string): Agent {
  return {
    id,
    name,
    address: "https://example.test",
    protocol: "openai",
    sealedKey: "key",
    settings: { callLimit: 0 },
  } as unknown as Agent;
}

function session(id: string): Session {
  return { id, agentId: "a1", title: id, messageCount: 3 } as Session;
}

function doc(over: Partial<PreparedDocument> = {}): PreparedDocument {
  return {
    id: "d1",
    name: "смета.txt",
    bytes: 5,
    text: "итого",
    kind: "text",
    truncated: false,
    data: new Blob(["итого"]),
    mime: "text/plain",
    ...over,
  } as PreparedDocument;
}

const image: PreparedImage = {
  dataUrl: "data:image/png;base64,AA",
  thumb: "thumb",
  width: 2,
  height: 2,
  bytes: 8,
};

const STORED_ATTACHMENTS = [
  { kind: "image", thumb: "thumb", width: 2, height: 2 },
  { kind: "file", name: "смета.txt", bytes: 5 },
];

/** Обещание, которое тест завершает сам: ответ, который ещё не пришёл. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function savedMessage(content: string): ServerPersonMessage {
  return {
    id: "pm-1",
    roomId: "room-1",
    authorId: "person-1",
    authorName: "Анна",
    content,
    createdAt: 1,
  } as ServerPersonMessage;
}

function setup(room: RoomPlace) {
  const draft = ref("");
  const pendingImages = ref<PreparedImage[]>([]);
  const pendingDocs = ref<PreparedDocument[]>([]);
  const contextChips = ref<ContextChip[]>([]);
  const contextStates = ref({});
  const error = ref("");
  const sessions = ref([session("s1"), session("s2")]);
  const activeSessionId = ref<string | null>("s1");
  const activeSession = computed(() => sessions.value.find((s) => s.id === activeSessionId.value));
  const agents = ref([agent("a1", "Альфа"), agent("a2", "Бета")]);
  const agentId = ref("a1");
  const messages = ref<Message[]>([]);
  const queue = ref<SendQueueItem[]>([]);
  const lifted = ref<{ message: Message } | null>(null);
  const tokenForms = new Map<string, string>();
  const t = ((key: string) => key) as never;

  const appendMessage = vi.fn(async (sessionId: string, role: string, content: string) => {
    const message = { id: "m1", sessionId, role, content, createdAt: 0 } as Message;
    messages.value = [...messages.value, message];
    return message;
  });
  const exchange = vi.fn(async (..._args: unknown[]) => undefined as void);
  const withinLimit = vi.fn(async () => true);
  const isBusySession = vi.fn((_id: string) => false);
  const postPersonMessage = vi.fn(async (_roomId: string, content: string) => savedMessage(content));
  const peopleClient = vi.fn(async (): Promise<{ postPersonMessage: typeof postPersonMessage } | null> => ({
    postPersonMessage,
  }));
  const rememberPersonMessage = vi.fn(async (..._args: unknown[]) => undefined);
  const confirmChunks = vi.fn(async () => true);
  const drafts = new Map<string | null, string>();
  const dropLifted = vi.fn(async () => {
    lifted.value = null;
  });
  const showTokenText = (text: string) => {
    draft.value = text;
  };

  const { takeComposer, restoreComposer } = useComposerPayload({
    draft,
    pendingImages,
    pendingDocs,
    contextChips,
    contextStates,
    tokenForms,
    activeSessionId,
    clearPending: () => {
      pendingImages.value = [];
      pendingDocs.value = [];
    },
    onTaken: () => undefined,
    showTokenText,
    readDraft: (id) => drafts.get(id) ?? "",
    writeDraft: (id, text) => void drafts.set(id, text),
  });

  const send = useChatSend({
    error,
    contextStates,
    activeSession,
    activeSessionId,
    sessions,
    agents,
    agentId,
    activeProjectId: ref(null),
    pendingTokenSendAck: () => false,
    clearPendingTokenSendAck: () => undefined,
    lifted,
    t,
    isTokenSession: () => false,
    tokensReady: () => true,
    loadTokens: async () => undefined,
    fixOutgoing: async (text: string) => ({ ok: true, text }),
    withinLimit,
    getAgentKey: async () => "key",
    showNotice: () => undefined,
    projectPreamble: async () => [],
    appendMessage,
    removeMessage: async () => undefined,
    listMessages: async () => [],
    messages,
    visibleHistory: (list: Message[]) => list,
    historyFor: (list: Message[]) => list,
    storedContent: (text: string) => text,
    keepForms: () => undefined,
    collectAutoTokens: () => undefined,
    exchange,
    notice: ref(""),
    activeAgent: ref(agents.value[0]),
    pendingTokenSend: ref(false),
    takeComposer,
    restoreComposer,
    dropLifted,
    showTokenText,
    keptForms: () => undefined,
    describeError: (e: unknown) => String(e),
    queue,
    immediate: ref({}),
    startQueued: () => undefined,
    stopTurn: () => undefined,
    isBusySession,
    liveTurnCount: () => 0,
    turnLimit: () => 3,
    newId: (prefix: string) => `${prefix}1`,
    startSession: async () => "s1",
  } as unknown as ChatSendDeps);

  const mentionTargets: MentionTarget[] = [
    { id: "person-2", name: "Борис", kind: "person" },
    { id: "a1", name: "Альфа", kind: "model" },
    { id: "a2", name: "Бета", kind: "model" },
  ];

  const { deliver } = useRoomSend({
    room,
    draft,
    error,
    activeSession,
    agentId,
    agents,
    messages,
    pendingDocs,
    lifted,
    mentionTargets: () => mentionTargets,
    closeMention: () => undefined,
    chooseAgent: async (id: string) => {
      agentId.value = id;
      sessions.value = sessions.value.map((s) =>
        s.id === activeSessionId.value ? { ...s, agentId: id } : s,
      );
    },
    peopleClient,
    rememberPersonMessage,
    appendMessage,
    storedContent: (text: string) => text,
    keepForms: () => undefined,
    takeComposer,
    restoreComposer,
    dropLifted,
    dispatchOrQueue: send.dispatchOrQueue,
    sendToAgent: send.sendNow,
    confirmChunks,
    describeError: (e: unknown) => String(e),
    t,
  });

  function compose(text: string, attachments = false): void {
    draft.value = text;
    if (!attachments) return;
    pendingImages.value = [image];
    pendingDocs.value = [doc()];
  }

  return {
    deliver, compose, draft, pendingImages, pendingDocs, contextChips, error, messages, queue,
    lifted, activeSessionId, appendMessage, exchange, withinLimit, isBusySession,
    postPersonMessage, peopleClient, rememberPersonMessage, confirmChunks, drafts, dropLifted,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useRoomSend: вложения", () => {
  it("канал без вызова модели: вложения ложатся в ленту вместе с текстом", async () => {
    const s = setup(CHANNEL);
    s.compose("смотрите смету", true);

    await s.deliver();

    expect(s.appendMessage).toHaveBeenCalledTimes(1);
    expect(s.appendMessage.mock.calls[0]).toEqual([
      "s1", "user", "смотрите смету", undefined, STORED_ATTACHMENTS,
    ]);
    expect(s.exchange).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("");
    expect(s.pendingImages.value).toEqual([]);
    expect(s.pendingDocs.value).toEqual([]);
  });

  it("канал с вызванной моделью: вложения уходят агенту", async () => {
    const s = setup(CHANNEL);
    s.compose("@Бета проверь", true);

    await s.deliver();

    const [target, called, text, media, , uploads] = s.exchange.mock.calls[0];
    expect((target as Session).id).toBe("s1");
    expect((called as Agent).id).toBe("a2");
    expect(text).toContain("итого");
    expect(media).toEqual([image.dataUrl]);
    expect(uploads).toHaveLength(1);
  });

  it("комната людей с вызванной моделью: вложения уходят модели и видны в ленте", async () => {
    const s = setup(PEOPLE);
    s.compose("@Бета проверь", true);

    await s.deliver();

    expect(s.postPersonMessage).toHaveBeenCalledWith("room-1", "@Бета проверь");
    const [, called, text, media, , uploads] = s.exchange.mock.calls[0];
    expect((called as Agent).id).toBe("a2");
    expect(text).toContain("итого");
    expect(media).toEqual([image.dataUrl]);
    expect(uploads).toHaveLength(1);
    expect(s.rememberPersonMessage).toHaveBeenCalledWith(
      "s1", "@Бета проверь", "pm-1", "Анна", 1, STORED_ATTACHMENTS,
    );
    expect(s.pendingDocs.value).toEqual([]);
  });

  it("комната людей без модели: сервер принимает только текст, вложения остаются в поле", async () => {
    const s = setup(PEOPLE);
    s.compose("@Борис глянь", true);

    await s.deliver();

    expect(s.postPersonMessage).toHaveBeenCalledWith("room-1", "@Борис глянь");
    expect(s.exchange).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("");
    expect(s.pendingImages.value).toEqual([image]);
    expect(s.pendingDocs.value).toHaveLength(1);
  });

  it("большой файл модели в комнате людей ждёт согласия; отказ ничего не отправляет", async () => {
    const s = setup(PEOPLE);
    s.compose("@Бета разбери");
    s.pendingDocs.value = [doc({ large: true, bytes: 60 * 1024 * 1024 })];
    s.confirmChunks.mockResolvedValueOnce(false);

    await s.deliver();

    expect(s.confirmChunks).toHaveBeenCalledWith(expect.objectContaining({ parts: 3, count: 1 }));
    expect(s.postPersonMessage).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("@Бета разбери");
    expect(s.pendingDocs.value).toHaveLength(1);
  });
});

describe("useRoomSend: набор текста во время ответа", () => {
  it("поле очищается до ответа модели, набранное потом не стирается", async () => {
    const s = setup(PEOPLE);
    const answer = deferred();
    s.exchange.mockReturnValueOnce(answer.promise);
    s.compose("@Бета привет");

    const done = s.deliver();
    await vi.waitFor(() => expect(s.exchange).toHaveBeenCalled());
    const whileAnswering = s.draft.value;
    s.draft.value = "следующая мысль";
    answer.resolve();
    await done;

    expect(s.draft.value).toBe("следующая мысль");
    expect(whileAnswering).toBe("");
  });

  it("набранное, пока сервер принимает сообщение, остаётся в поле", async () => {
    const s = setup(PEOPLE);
    const post = deferred<ServerPersonMessage>();
    s.postPersonMessage.mockReturnValueOnce(post.promise);
    s.compose("@Борис привет");

    const done = s.deliver();
    await vi.waitFor(() => expect(s.postPersonMessage).toHaveBeenCalled());
    s.draft.value = "ещё";
    post.resolve(savedMessage("@Борис привет"));
    await done;

    expect(s.draft.value).toBe("ещё");
  });

  it("модель занята: людям сообщение уходит, ход ждёт очереди без повтора в ленте", async () => {
    const s = setup(PEOPLE);
    s.isBusySession.mockReturnValue(true);
    s.compose("@Бета второй вопрос", true);

    await s.deliver();

    expect(s.postPersonMessage).toHaveBeenCalledTimes(1);
    expect(s.exchange).not.toHaveBeenCalled();
    expect(s.queue.value).toHaveLength(1);
    expect(s.queue.value[0]).toMatchObject({
      sessionId: "s1", persist: false, text: "@Бета второй вопрос", images: [image],
    });
    expect(s.queue.value[0].docs).toHaveLength(1);
  });

  it("комнату сменили во время отправки: ход остаётся в своём диалоге", async () => {
    const s = setup(PEOPLE);
    const post = deferred<ServerPersonMessage>();
    s.postPersonMessage.mockReturnValueOnce(post.promise);
    s.compose("@Бета привет");

    const done = s.deliver();
    await vi.waitFor(() => expect(s.postPersonMessage).toHaveBeenCalled());
    s.activeSessionId.value = "s2";
    post.resolve(savedMessage("@Бета привет"));
    await done;

    expect((s.exchange.mock.calls[0][0] as Session).id).toBe("s1");
  });
});

describe("useRoomSend: отказ отправки", () => {
  it("сервер не принял: текст и вложения возвращаются, модель не зовётся", async () => {
    const s = setup(PEOPLE);
    s.postPersonMessage.mockRejectedValueOnce(new Error("503"));
    s.compose("@Бета проверь", true);

    await s.deliver();

    expect(s.error.value).toBe("messenger.peopleSendFailed");
    expect(s.exchange).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("@Бета проверь");
    expect(s.pendingImages.value).toEqual([image]);
    expect(s.pendingDocs.value).toHaveLength(1);
  });

  it("место не подключено: поле остаётся как было", async () => {
    const s = setup(PEOPLE);
    s.peopleClient.mockResolvedValueOnce(null);
    s.compose("всем привет");

    await s.deliver();

    expect(s.error.value).toBe("messenger.peopleSendFailed");
    expect(s.draft.value).toBe("всем привет");
  });

  it("отказ пришёл, когда уже набирали дальше: сохраняется и то и другое", async () => {
    const s = setup(PEOPLE);
    const post = deferred<ServerPersonMessage>();
    s.postPersonMessage.mockReturnValueOnce(post.promise);
    s.compose("первое");

    const done = s.deliver();
    await vi.waitFor(() => expect(s.postPersonMessage).toHaveBeenCalled());
    s.draft.value = "второе";
    post.reject(new Error("обрыв"));
    await done;

    expect(s.draft.value).toBe("первое\nвторое");
  });

  it("отказ пришёл в другом диалоге: текст ложится в черновик своего", async () => {
    const s = setup(PEOPLE);
    const post = deferred<ServerPersonMessage>();
    s.postPersonMessage.mockReturnValueOnce(post.promise);
    s.compose("для первой комнаты");

    const done = s.deliver();
    await vi.waitFor(() => expect(s.postPersonMessage).toHaveBeenCalled());
    s.activeSessionId.value = "s2";
    s.draft.value = "черновик второй";
    post.reject(new Error("обрыв"));
    await done;

    expect(s.draft.value).toBe("черновик второй");
    expect(s.drafts.get("s1")).toBe("для первой комнаты");
  });

  it("модель упёрлась в лимит: людям ушло один раз, вложения возвращаются", async () => {
    const s = setup(PEOPLE);
    s.withinLimit.mockResolvedValueOnce(false);
    s.compose("@Бета проверь", true);

    await s.deliver();

    expect(s.postPersonMessage).toHaveBeenCalledTimes(1);
    expect(s.exchange).not.toHaveBeenCalled();
    // Текст уже в комнате: вернуть его в поле — значит отправить людям дважды.
    expect(s.draft.value).toBe("");
    expect(s.pendingImages.value).toEqual([image]);
    expect(s.pendingDocs.value).toHaveLength(1);
  });

  it("потолок канала выбран: текст и вложения остаются в поле", async () => {
    const s = setup(CHANNEL);
    s.withinLimit.mockResolvedValueOnce(false);
    s.compose("@Бета проверь", true);

    await s.deliver();

    expect(s.appendMessage).not.toHaveBeenCalled();
    expect(s.draft.value).toBe("@Бета проверь");
    expect(s.pendingImages.value).toEqual([image]);
    expect(s.pendingDocs.value).toHaveLength(1);
  });
});

describe("useRoomSend: остальное", () => {
  it("обычный диалог идёт прежним путём", async () => {
    const s = setup({});
    s.compose("привет");

    await s.deliver();

    expect(s.postPersonMessage).not.toHaveBeenCalled();
    expect(s.exchange).toHaveBeenCalledTimes(1);
    expect(s.draft.value).toBe("");
  });

  it("канал без вызова модели: новая реплика заменяет забранную на правку", async () => {
    const s = setup(CHANNEL);
    s.lifted.value = { message: { id: "old", sessionId: "s1" } as Message };
    s.compose("исправлено");

    await s.deliver();

    expect(s.dropLifted).toHaveBeenCalledTimes(1);
  });

  it("канал без вызова модели: чипы контекста ждут следующего обращения к модели", async () => {
    const s = setup(CHANNEL);
    const chip = { key: "k", kind: "session", mode: "full", id: "s2", title: "Отчёт" } as ContextChip;
    s.contextChips.value = [chip];
    s.compose("коллегам");

    await s.deliver();

    expect(s.contextChips.value).toEqual([chip]);
  });
});
