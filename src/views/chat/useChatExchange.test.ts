import { describe, expect, it, vi, beforeEach } from "vitest";
import { nextTick, ref } from "vue";
import { useChatExchange, type ChatExchangeDeps, type ExchangeReply, type ExchangeRequest } from "./useChatExchange";
import type { Agent, Message, Session } from "@/storage/types";

const agent = (over: Partial<Agent> = {}): Agent =>
  ({
    id: "a1",
    name: "Pico",
    protocol: "pico",
    settings: { callLimit: 0, llmModel: "deepseek" },
    ...over,
  }) as Agent;

const session = (over: Partial<Session> = {}): Session =>
  ({ id: "s1", title: "Диалог", ...over }) as Session;

const history: Message[] = [
  { id: "m1", sessionId: "s1", role: "user", content: "привет", createdAt: 1_000 } as Message,
];

const message = (id: string): Message =>
  ({ id, sessionId: "s1", role: "assistant", content: "", createdAt: 0 }) as Message;

const reply: ExchangeReply = {
  reply: "ответ",
  incoming: [],
  serverId: "srv-1",
  model: "m",
};

/** Ошибка с кодом — по нему домен решает, что делать с ходом. */
const failure = (code?: string) =>
  Object.assign(new Error("boom"), code ? { code } : {});

function setup(over: Partial<ChatExchangeDeps<{ id: string }>> = {}) {
  const base = {
    activeSessionId: ref<string | null>("s1"),
    error: ref(""),
    lastText: ref(""),
    autoSpeak: ref(false),
    notice: ref(""),
    usedToday: ref(0),
    focusComposer: vi.fn(() => null),
    takeImmediate: vi.fn(() => undefined),
    turnOf: vi.fn(() => undefined),
    openTurn: vi.fn(),
    patchTurn: vi.fn(),
    closeTurn: vi.fn(),
    appendStream: vi.fn(),
    appendMessage: vi.fn(async () => message("m-new")),
    removeMessageByServerId: vi.fn(async () => undefined),
    sendTurn: vi.fn(async () => reply),
    startQueued: vi.fn(),
    pumpQueue: vi.fn(),
    stopDictation: vi.fn(),
    storedContent: vi.fn((text: string) => text),
    spokenContent: vi.fn((text: string) => text),
    speak: vi.fn(),
    isTokenSession: vi.fn(() => false),
    setSessionError: vi.fn(),
    showNotice: vi.fn(),
    notifyAnswer: vi.fn(),
    rememberPendingTurn: vi.fn(),
    forgetPendingTurn: vi.fn(),
    reportAgentUse: vi.fn(),
    recordCall: vi.fn(async () => undefined),
    refreshUsage: vi.fn(async () => undefined),
    scheduleLinkRetry: vi.fn(),
    t: ((key: string) => key) as never,
  } as ChatExchangeDeps<{ id: string }>;
  const deps = { ...base, ...over } as ChatExchangeDeps<{ id: string }>;
  const api = useChatExchange(deps);
  return { api, deps, ...deps };
}

const opts = () => ({ timeout: 1_000 });

describe("useChatExchange", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("успешный ход: ответ в ленте, ход забыт, очередь раздаётся", async () => {
    const ctx = setup();
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.rememberPendingTurn).toHaveBeenCalledWith({
      sessionId: "s1",
      text: "привет",
      at: expect.any(Number),
    });
    expect(ctx.appendMessage).toHaveBeenCalledTimes(1);
    const args = vi.mocked(ctx.appendMessage).mock.calls[0];
    expect(args[0]).toBe("s1");
    expect(args[1]).toBe("assistant");
    expect(args[2]).toBe("ответ");
    expect(args[6]).toBe("srv-1");
    expect(ctx.forgetPendingTurn).toHaveBeenCalledWith("s1", "привет");
    expect(ctx.reportAgentUse).toHaveBeenCalledWith(agent(), session(), "привет", "m");
    expect(ctx.recordCall).toHaveBeenCalledWith("a1");
    expect(ctx.refreshUsage).toHaveBeenCalled();
    expect(ctx.notifyAnswer).toHaveBeenCalledWith({
      sessionId: "s1",
      agentName: "Pico",
      text: "ответ",
      generic: false,
    });
    expect(ctx.patchTurn).toHaveBeenCalledWith("s1", { streaming: "" });
    expect(ctx.closeTurn).toHaveBeenCalledWith("s1");
    expect(ctx.pumpQueue).toHaveBeenCalledWith(undefined);
  });

  it("пустой ответ: плашка с повтором, пустой пузырь не рисуется", async () => {
    const ctx = setup({
      sendTurn: vi.fn(async () => ({ reply: "   \n", incoming: [] })),
    });
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.appendMessage).not.toHaveBeenCalled();
    expect(ctx.error.value).toBe("chat.error.noAnswer");
    expect(ctx.forgetPendingTurn).toHaveBeenCalledWith("s1", "привет");
    expect(ctx.notifyAnswer).not.toHaveBeenCalled();
    expect(ctx.recordCall).not.toHaveBeenCalled();
    expect(ctx.pumpQueue).toHaveBeenCalledWith("s1");
  });

  it("текст в кадрах: пустой reply — не молчание", async () => {
    const ctx = setup({
      sendTurn: vi.fn(async (request: ExchangeRequest) => {
        request.events.delta("часть ответа");
        return { reply: "", incoming: [] };
      }),
    });
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.appendMessage).toHaveBeenCalledTimes(1);
    expect(ctx.error.value).toBe("");
  });

  it("карточки инструментов не считаются ответом", async () => {
    const ctx = setup({
      sendTurn: vi.fn(async (request: ExchangeRequest) => {
        request.events.message({ id: "tool-1", kind: "tool_calls", content: "exec" });
        return { reply: "", incoming: [] };
      }),
    });
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.error.value).toBe("chat.error.noAnswer");
    expect(ctx.pumpQueue).toHaveBeenCalledWith("s1");
  });

  it("пул моделей не пишет вызов отдельно", async () => {
    const ctx = setup();
    await ctx.api.run(session(), agent({ protocol: "model_pool" }), "привет", [], history);
    expect(ctx.recordCall).not.toHaveBeenCalled();
  });

  it("обрыв связи: плашка, повтор по расписанию, ход остаётся в памяти", async () => {
    const ctx = setup();
    vi.mocked(ctx.sendTurn).mockRejectedValueOnce(failure("network"));
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.scheduleLinkRetry).toHaveBeenCalledWith("s1");
    expect(ctx.forgetPendingTurn).not.toHaveBeenCalled();
    expect(ctx.error.value).toBe("");
    expect(ctx.pumpQueue).toHaveBeenCalledWith("s1");
  });

  it("остановка пользователем: тост, без повтора по связи", async () => {
    const ctx = setup({ turnOf: vi.fn(() => ({ stoppedByUser: true }) as never) });
    vi.mocked(ctx.sendTurn).mockRejectedValueOnce(failure("network"));
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.scheduleLinkRetry).not.toHaveBeenCalled();
    expect(ctx.showNotice).toHaveBeenCalledWith("chat.stopped", undefined);
    expect(ctx.error.value).toBe("");
  });

  it("ход потерян на сервере: один повтор, второй уже без права на повтор", async () => {
    const ctx = setup();
    vi.mocked(ctx.sendTurn).mockRejectedValue(failure("turn_lost"));
    await ctx.api.run(session(), agent(), "привет", [], history);

    await vi.waitFor(() => expect(ctx.sendTurn).toHaveBeenCalledTimes(2), opts());
    // Повтор без allowResend: второй turn_lost домен считает обрывом связи —
    // плашки нет, повтор по расписанию есть.
    await vi.waitFor(() => expect(ctx.scheduleLinkRetry).toHaveBeenCalledWith("s1"), opts());
    expect(ctx.error.value).toBe("");
    expect(ctx.sendTurn).toHaveBeenCalledTimes(2);
  });

  it("фоновая сессия: ошибка уходит в её строку, а не в общую", async () => {
    const ctx = setup({ activeSessionId: ref<string | null>("other") });
    vi.mocked(ctx.sendTurn).mockRejectedValueOnce(failure());
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.setSessionError).toHaveBeenCalledWith("s1", "boom");
    expect(ctx.error.value).toBe("");
    expect(ctx.notifyAnswer).not.toHaveBeenCalled();
  });

  it("отложенная реплика стартует после хода", async () => {
    const ctx = setup({ takeImmediate: vi.fn(() => ({ id: "q1" })) });
    await ctx.api.run(session(), agent(), "привет", [], history);

    expect(ctx.startQueued).toHaveBeenCalledWith({ id: "q1" });
  });

  it("озвучка только для открытого диалога с непустым ответом", async () => {
    const ctx = setup({ autoSpeak: ref(true) });
    await ctx.api.run(session(), agent(), "привет", [], history);
    expect(ctx.speak).toHaveBeenCalledWith("m-new", "ответ");

    const bg = setup({ autoSpeak: ref(true), activeSessionId: ref<string | null>("other") });
    await bg.api.run(session(), agent(), "привет", [], history);
    expect(bg.speak).not.toHaveBeenCalled();
  });

  it("лимит вызовов: остаток показывается в статусе", async () => {
    const ctx = setup({ usedToday: ref(2) });
    await ctx.api.run(
      session(),
      agent({ settings: { callLimit: 5, llmModel: "deepseek" } as never }),
      "привет",
      [],
      history,
    );
    expect(ctx.notice.value).toBe("chat.remaining");
  });

  it("фокус возвращается в поле ввода только для открытого диалога", async () => {
    const focus = vi.fn();
    const ctx = setup({ focusComposer: vi.fn(() => ({ focus })) });
    await ctx.api.run(session(), agent(), "привет", [], history);
    await nextTick();
    expect(focus).toHaveBeenCalled();
  });
});
