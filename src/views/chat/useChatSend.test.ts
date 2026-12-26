/**
 * Доставка реплики агенту: порядок проверок и шагов.
 *
 * Всё внешнее подставное: предмет проверки — не подстановка токенов и не ход,
 * а последовательность «кого спросить → можно ли → создать диалог → записать
 * в историю → сходить к агенту» и то, что на каждом отказе возвращается false
 * и ставится понятная ошибка.
 */
import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, Message, Session } from "@/storage/types";
import type { ChatSendDeps, SendQueueItem } from "./useChatSend";

vi.mock("@/lib/tokens/outgoing", () => ({ forAgent: (text: string) => text }));
vi.mock("@/lib/tokens/safe-document", async () => ({
  ...(await vi.importActual<typeof import("@/lib/tokens/safe-document")>("@/lib/tokens/safe-document")),
  documentForAgent: async (doc: unknown) => doc,
}));
vi.mock("@/domain/documents", () => ({
  documentsToMessage: (text: string) => text,
  documentToUploads: async () => [{ dataUrl: "", filename: "", contentType: "" }],
}));
vi.mock("@/lib/context/context-resolve", () => ({
  withContext: (text: string, parts: unknown[]) =>
    parts && (parts as unknown[]).length > 0 ? `CTX(${(parts as unknown[]).length}):${text}` : text,
  resolveContext: vi.fn(async () => ({ parts: [], errors: [] })),
}));

vi.mock("@/lib/project/project-preamble", async () => {
  const actual = await vi.importActual<typeof import("@/lib/project/project-preamble")>("@/lib/project/project-preamble");
  return actual;
});

const { useChatSend } = await import("./useChatSend");
const { resolveContext } = await import("@/lib/context/context-resolve");

function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: "a1",
    name: "Агент",
    address: "https://example.test",
    protocol: "openai",
    sealedKey: "key",
    settings: { callLimit: 0 },
    ...over,
  } as Agent;
}

function session(id = "s1", over: Partial<Session> = {}): Session {
  return { id, agentId: "a1", title: "Диалог", ...over } as Session;
}

function message(id: string, sessionId = "s1", content = id): Message {
  return { id, sessionId, role: "user", content, createdAt: 0 } as Message;
}

function setup(over: Partial<ChatSendDeps> = {}) {
  const error = ref("");
  const state = {
    error,
    contextStates: ref({}),
    activeSession: ref<Session | undefined>(session()),
    activeSessionId: ref<string | null>("s1"),
    sessions: ref<Session[]>([session()]),
    agents: ref<Agent[]>([agent()]),
    agentId: ref("a1"),
    activeProjectId: ref<string | null>(null),
    pendingTokenSendAck: vi.fn(() => false),
    clearPendingTokenSendAck: vi.fn(),
  };

  const base = {
    ...state,
    t: ((key: string) => key) as never,
    isTokenSession: vi.fn(() => false),
    tokensReady: vi.fn(() => true),
    loadTokens: vi.fn(async () => undefined),
    fixOutgoing: vi.fn(async (text: string) => ({ ok: true, text })),
    withinLimit: vi.fn(async () => true),
    createSession: vi.fn(async (agentId: string) => session("s-new", { agentId })),
    claimPendingTokens: vi.fn(async () => undefined),
    applyPendingTokenMode: vi.fn(async () => undefined),
    ackTokenSend: vi.fn(async () => undefined),
    loadMessages: vi.fn(async () => undefined),
    getAgentKey: vi.fn(async () => "key"),
    showNotice: vi.fn(),
    projectPreamble: vi.fn(async () => []),
    appendMessage: vi.fn(async (sessionId: string, _role, content: string) =>
      message("m1", sessionId, content),
    ),
    removeMessage: vi.fn(async () => undefined),
    listMessages: vi.fn(async () => [message("m-old")]),
    messages: ref<Message[]>([message("m1")]),
    visibleHistory: vi.fn((list: Message[]) => list),
    historyFor: vi.fn((list: Message[]) => list),
    storedContent: vi.fn((text: string) => text),
    keepForms: vi.fn(),
    collectAutoTokens: vi.fn(),
    exchange: vi.fn(async () => undefined),
    lifted: ref(null),
    notice: ref(""),
    activeAgent: ref<Agent | undefined>(agent()),
    pendingTokenSend: ref(false),
    takeComposer: vi.fn(() => ({ text: "привет", images: [], docs: [] })),
    restoreComposer: vi.fn(),
    dropLifted: vi.fn(async () => undefined),
    showTokenText: vi.fn(),
    keptForms: vi.fn(() => undefined),
    describeError: vi.fn((e: unknown) => String(e)),
    queue: ref<SendQueueItem[]>([]),
    immediate: ref<Record<string, SendQueueItem>>({}),
    startQueued: vi.fn(),
    stopTurn: vi.fn(),
    isBusySession: vi.fn(() => false),
    liveTurnCount: vi.fn(() => 0),
    turnLimit: vi.fn(() => 2),
    newId: vi.fn((prefix: string) => `${prefix}1`),
    startSession: vi.fn(async () => "s-new"),
  };

  const deps = { ...base, ...over } as ChatSendDeps;
  const api = useChatSend(deps);
  return { api, deps, ...deps };
}

const payload = { text: "привет", images: [], docs: [] };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useChatSend.dispatch", () => {
  it("автономный ход останавливается, когда потолок уже выбран", async () => {
    const withinLimit = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const continueAutonomous = vi.fn(async () => "continue");
    const s = setup({ withinLimit, continueAutonomous });
    await expect(s.api.dispatch(payload, true)).resolves.toBe(true);
    expect(s.exchange).toHaveBeenCalledTimes(1);
    expect(continueAutonomous).toHaveBeenCalledTimes(1);
  });

  it("без подключения агента — ошибка и отказ", async () => {
    const s = setup({ agents: ref([]) });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(false);
    expect(s.error.value).toBe("chat.error.chooseAgent");
    expect(s.exchange).not.toHaveBeenCalled();
  });

  it("без ключа отправки нет", async () => {
    const s = setup({ agents: ref([agent({ sealedKey: undefined })]) });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(false);
    expect(s.error.value).toBe("chat.error.noKey");
  });

  it("справочник не прочитан — пробуем прочитать и без него не шлём", async () => {
    const loadTokens = vi.fn(async () => undefined);
    const s = setup({ tokensReady: vi.fn(() => false), loadTokens });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(false);
    expect(loadTokens).toHaveBeenCalledTimes(1);
    expect(s.error.value).toBe("chat.tokenGuard");
  });

  it("защищённый диалог не отправляет картинки и архивы, обычный — отправляет", async () => {
    const zip = { kind: "file", name: "a.zip", text: "", bytes: 1 } as never;
    const files = { ...payload, images: [{ dataUrl: "data:" }] as never, docs: [zip] };
    const s = setup({ isTokenSession: vi.fn(() => true) });
    await expect(s.api.dispatch(files, true)).resolves.toBe(false);
    expect(s.error.value).toBe("chat.uncheckableFiles");
    expect(s.appendMessage).not.toHaveBeenCalled();
    expect(s.exchange).not.toHaveBeenCalled();

    const open = setup();
    await expect(open.api.dispatch(files, true)).resolves.toBe(true);
    expect(open.exchange).toHaveBeenCalled();
  });

  it("лимит вызовов исчерпан — отказ без записи в историю", async () => {
    const s = setup({ withinLimit: vi.fn(async () => false) });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(false);
    expect(s.appendMessage).not.toHaveBeenCalled();
  });

  it("реплика из очереди без своего диалога никуда не переезжает", async () => {
    const s = setup();

    await expect(s.api.dispatch(payload, true, "gone")).resolves.toBe(false);
    expect(s.error.value).toBe("chat.error.noSession");
    expect(s.appendMessage).not.toHaveBeenCalled();
  });

  it("новый диалог: создаётся, получает намерения, открывается", async () => {
    const s = setup({ activeSession: ref(undefined), activeSessionId: ref(null) });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(true);
    expect(s.createSession).toHaveBeenCalledWith("a1", "привет", undefined);
    expect(s.claimPendingTokens).toHaveBeenCalledWith("s-new");
    expect(s.applyPendingTokenMode).toHaveBeenCalledWith("s-new", expect.anything());
    expect(s.loadMessages).toHaveBeenCalledWith("s-new");
  });

  it("первый ход в проекте подмешивает преамбулу в текст агенту", async () => {
    const projectPreamble = vi.fn(async () => [
      { kind: "project" as const, mode: "full" as const, title: "Gena · контекст", body: "термины" },
    ]);
    const createSession = vi.fn(async (agentId: string) =>
      session("s-new", { agentId, projectId: "p1", messageCount: 0 }),
    );
    const s = setup({
      activeSession: ref(undefined),
      activeSessionId: ref(null),
      createSession,
      projectPreamble,
    });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(true);
    expect(projectPreamble).toHaveBeenCalledWith("p1");
    expect(s.exchange).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s-new" }),
      expect.anything(),
      "CTX(1):привет",
      [],
      expect.anything(),
      [],
    );
  });

  it("повторный ход в том же диалоге преамбулу не зовёт", async () => {
    const projectPreamble = vi.fn(async () => [
      { kind: "project" as const, mode: "full" as const, title: "Gena · контекст", body: "термины" },
    ]);
    const s = setup({
      activeSession: ref(session("s1", { projectId: "p1", messageCount: 4 })),
      sessions: ref([session("s1", { projectId: "p1", messageCount: 4 })]),
      projectPreamble,
    });

    await expect(s.api.dispatch(payload, true)).resolves.toBe(true);
    expect(projectPreamble).not.toHaveBeenCalled();
  });

  it("подтверждение с экрана нового диалога переносится и сбрасывается", async () => {
    const s = setup({
      activeSession: ref(undefined),
      activeSessionId: ref(null),
      pendingTokenSendAck: vi.fn(() => true),
    });

    await s.api.dispatch(payload, true);

    expect(s.ackTokenSend).toHaveBeenCalledWith("s-new");
    expect(s.clearPendingTokenSendAck).toHaveBeenCalled();
  });

  it("persist=false не дублирует реплику в истории, но ход идёт", async () => {
    const s = setup();

    await expect(s.api.dispatch(payload, false)).resolves.toBe(true);
    expect(s.appendMessage).not.toHaveBeenCalled();
    expect(s.exchange).toHaveBeenCalledTimes(1);
  });

  it("забранная из истории реплика уходит, её id выпадает из контекста", async () => {
    // В поле ввода лежит именно та реплика, которую сейчас заменит новая.
    const removed = message("m-old");
    const s = setup({
      lifted: ref({ message: removed }),
      messages: ref([removed, message("m1")]),
    });

    await s.api.dispatch(payload, true, "s1", removed);

    expect(s.lifted.value).toBeNull();
    expect(s.removeMessage).toHaveBeenCalledWith(removed);
    const history = (s.exchange as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0][4] as Message[];
    expect(history.map((m) => m.id)).toEqual(["m1"]);
  });

  it("документы и картинки едут вложением и медиа", async () => {
    const s = setup();
    const doc = {
      id: "d1",
      name: "четвёртый.docx",
      bytes: 10,
      text: "текст",
      kind: "docx" as const,
      truncated: false,
      data: new Blob([new Uint8Array([1, 2, 3])]),
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    const image = {
      dataUrl: "data:image/png;base64,AA",
      thumb: "t",
      width: 2,
      height: 2,
      bytes: 8,
    };

    await s.api.dispatch({ text: "смотри", images: [image], docs: [doc] }, true);

    expect(s.appendMessage).toHaveBeenCalledWith(
      "s1",
      "user",
      "смотри",
      undefined,
      [
        { kind: "image", thumb: "t", width: 2, height: 2 },
        { kind: "file", name: "четвёртый.docx", bytes: 10 },
      ],
    );
    expect(s.exchange).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s1" }),
      expect.anything(),
      "смотри",
      ["data:image/png;base64,AA"],
      expect.any(Array),
      expect.any(Array),
    );
  });

  it("контекст соседних диалогов собирается и его сбой виден в плашке", async () => {
    (resolveContext as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce(
      { parts: [], errors: [{ title: "Отчёт" }] },
    );
    const s = setup();
    const chip = {
      key: "k",
      kind: "session" as const,
      mode: "full" as const,
      id: "s2",
      title: "Отчёт",
    };

    await s.api.dispatch({ ...payload, context: [chip] }, true);

    expect(resolveContext).toHaveBeenCalled();
    expect(s.showNotice).toHaveBeenCalledWith("chat.ctx.errorChip", 6000);
  });

  it("невидимый диалог читает историю с диска", async () => {
    const s = setup({ activeSessionId: ref("other") });

    await s.api.dispatch(payload, true, "s1");

    expect(s.listMessages).toHaveBeenCalledWith("s1");
  });

  it("формы вхождений ждут реплику, которую могут забрать обратно", async () => {
    const s = setup();

    await s.api.dispatch({ ...payload, forms: ["⟦сумма⟧", "5000"] }, true);

    expect(s.keepForms).toHaveBeenCalledWith("m1", ["⟦сумма⟧", "5000"]);
  });
});

describe("useChatSend.send", () => {
  it("без агента не отправляет и не чистит поле", async () => {
    const s = setup({ activeAgent: ref(undefined) });

    await s.api.send();

    expect(s.error.value).toBe("chat.error.chooseAgent");
    expect(s.takeComposer).not.toHaveBeenCalled();
  });

  it("в защищённом диалоге первая отправка ждёт подтверждения", async () => {
    const s = setup({
      isTokenSession: vi.fn(() => true),
      activeSession: ref(session("s1", { tokenSendAck: false } as Partial<Session>)),
    });

    await s.api.send();

    expect(s.pendingTokenSend.value).toBe(true);
    expect(s.takeComposer).not.toHaveBeenCalled();
  });

  it("отправка очищает прежние плашки и уходит в доставку", async () => {
    const s = setup();
    s.error.value = "старая ошибка";
    s.notice.value = "старая подсказка";

    await s.api.send();

    expect(s.error.value).toBe("");
    expect(s.notice.value).toBe("");
    expect(s.exchange).toHaveBeenCalledTimes(1);
  });
});

describe("useChatSend.sendNow", () => {
  it("пустое поле — тихий выход без ошибок", async () => {
    const s = setup({ takeComposer: vi.fn(() => null) });

    await s.api.sendNow();

    expect(s.exchange).not.toHaveBeenCalled();
  });

  it("занятый диалог — реплика уходит в очередь, а не в агента", async () => {
    const s = setup({ isBusySession: vi.fn(() => true) });

    await s.api.sendNow();

    expect(s.dropLifted).toHaveBeenCalled();
    expect(s.queue.value).toHaveLength(1);
    expect(s.queue.value[0].sessionId).toBe("s1");
    expect(s.exchange).not.toHaveBeenCalled();
  });

  it("все слоты заняты — тоже очередь, даже в свободном диалоге", async () => {
    const s = setup({ liveTurnCount: vi.fn(() => 2), turnLimit: vi.fn(() => 2) });

    await s.api.sendNow();

    expect(s.queue.value).toHaveLength(1);
    expect(s.exchange).not.toHaveBeenCalled();
  });

  it("в защищённом диалоге в очередь кладётся текст токенами", async () => {
    const s = setup({
      isBusySession: vi.fn(() => true),
      storedContent: vi.fn(() => "⟦сумма⟧"),
    });

    await s.api.sendNow();

    expect(s.queue.value[0].text).toBe("⟦сумма⟧");
  });

  it("из «Нового диалога» при занятых слотах диалог создаётся сразу", async () => {
    // У нового диалога ещё нет id, поэтому «занят» он быть не может: очередь
    // возникает только из-за потолка одновременных ходов.
    const s = setup({
      activeSessionId: ref(null),
      liveTurnCount: vi.fn(() => 2),
      turnLimit: vi.fn(() => 2),
      startSession: vi.fn(async () => "s-fresh"),
    });

    await s.api.sendNow();

    expect(s.startSession).toHaveBeenCalledWith("привет");
    expect(s.queue.value[0].sessionId).toBe("s-fresh");
  });

  it("не ушло — забранная из истории реплика возвращается в поле", async () => {
    const removed = message("m-old");
    const s = setup({
      agents: ref([agent({ sealedKey: undefined })]),
      lifted: ref({ message: removed }),
    });

    await s.api.sendNow();

    expect(s.showTokenText).toHaveBeenCalledWith(removed.content, undefined);
  });

  it("не ушло — реплика возвращается в поле целиком", async () => {
    const s = setup({ withinLimit: vi.fn(async () => false) });

    await s.api.sendNow();

    expect(s.restoreComposer).toHaveBeenCalledWith(payload, "s1");
  });

  it("падение доставки превращается в текст ошибки", async () => {
    const s = setup({ agents: ref([]) });

    await s.api.sendNow();

    expect(s.error.value).toBe("chat.error.chooseAgent");
  });
});

describe("useChatSend: очередь", () => {
  const item: SendQueueItem = {
    id: "q1",
    persist: true,
    sessionId: "s1",
    at: 0,
    text: "в очереди",
    images: [],
    docs: [],
  };

  it("свободный диалог — реплика уходит сразу", async () => {
    const s = setup({ queue: ref([item]) });

    s.api.sendQueuedNow("q1");

    expect(s.startQueued).toHaveBeenCalledWith(item);
    expect(s.stopTurn).not.toHaveBeenCalled();
    expect(s.queue.value).toHaveLength(0);
  });

  it("занятый диалог — ход прерывается, реплика ждёт «отправить сейчас»", async () => {
    const s = setup({ queue: ref([item]), isBusySession: vi.fn(() => true) });

    s.api.sendQueuedNow("q1");

    expect(s.stopTurn).toHaveBeenCalledWith("s1");
    expect(s.immediate.value.s1).toEqual(item);
    expect(s.startQueued).not.toHaveBeenCalled();
  });

  it("неизвестная реплика ничего не ломает", async () => {
    const s = setup({ queue: ref([item]) });

    s.api.sendQueuedNow("нет-такой");

    expect(s.startQueued).not.toHaveBeenCalled();
    expect(s.queue.value).toHaveLength(1);
  });

  it("удаление убирает только свою реплику", async () => {
    const other = { ...item, id: "q2" };
    const s = setup({ queue: ref([item, other]) });

    s.api.removeQueued("q1");

    expect(s.queue.value.map((q) => q.id)).toEqual(["q2"]);
  });
});
