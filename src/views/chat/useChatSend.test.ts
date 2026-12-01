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
import type { ChatSendDeps } from "./useChatSend";

vi.mock("@/lib/tokens/outgoing", () => ({ forAgent: (text: string) => text }));
vi.mock("@/lib/documents", () => ({ documentsToMessage: (text: string) => text }));
vi.mock("@/lib/context-resolve", () => ({
  withContext: (text: string) => text,
  resolveContext: vi.fn(async () => ({ parts: [], errors: [] })),
}));

const { useChatSend } = await import("./useChatSend");
const { resolveContext } = await import("@/lib/context-resolve");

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
    privacySendTypes: ref(null),
    pendingTokenSendAck: vi.fn(() => false),
    clearPendingTokenSendAck: vi.fn(),
  };

  const deps: ChatSendDeps = {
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
    ...over,
  };

  const api = useChatSend(deps);
  return { api, deps, ...deps };
}

const payload = { text: "привет", images: [], docs: [] };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useChatSend.dispatch", () => {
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
