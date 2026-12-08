import { describe, expect, it, vi, beforeEach } from "vitest";
import { ref } from "vue";
import { useTurnListen, type TurnListenDeps } from "./useTurnListen";
import type { Agent, Message, Session } from "@/storage/types";

const agent = (over: Partial<Agent> = {}): Agent =>
  ({
    id: "a1",
    name: "Pico",
    protocol: "pico",
    ...over,
  }) as Agent;

const session = (over: Partial<Session> = {}): Session =>
  ({
    id: "s1",
    title: "Диалог",
    ...over,
  }) as Session;

const history: Message[] = [
  { id: "m1", sessionId: "s1", role: "user", content: "привет", createdAt: 1_000 } as Message,
];

const message = (id: string, over: Partial<Message> = {}): Message =>
  ({ id, sessionId: "s1", role: "assistant", content: "", createdAt: 0, ...over }) as Message;

function setup(over: Partial<TurnListenDeps> = {}) {
  const listen = vi.fn(async () => ({ reply: "ответ", serverId: "srv-1" })) as never;
  const base: TurnListenDeps = {
    activeSessionId: ref("s1"),
    autoSpeak: ref(false),
    t: ((key: string) => key) as never,
    listen,
    getAgentKey: vi.fn(async () => "key"),
    patchTurn: vi.fn(),
    appendStream: vi.fn(),
    appendMessage: vi.fn(async () => message("m-new")),
    removeMessageByServerId: vi.fn(async () => undefined),
    storedContent: vi.fn((text: string) => text),
    spokenContent: vi.fn((text: string) => text),
    showNotice: vi.fn(),
    collectIncoming: vi.fn(async () => []),
    recordCall: vi.fn(async () => undefined),
    refreshUsage: vi.fn(async () => undefined),
    speak: vi.fn(),
  };
  const deps = { ...base, ...over } as TurnListenDeps;
  const api = useTurnListen(deps);
  return { api, deps, ...deps };
}

describe("useTurnListen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ответ, который пришёл сразу — «answered», реплика записана", async () => {
    const s = setup();

    const outcome = await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(outcome).toBe("answered");
    expect(s.appendMessage).toHaveBeenCalledWith(
      "s1",
      "assistant",
      "ответ",
      undefined,
      [],
      expect.any(Number),
      "srv-1",
      "a1",
      undefined,
      undefined,
    );
    expect(s.recordCall).toHaveBeenCalledWith("a1");
    expect(s.refreshUsage).toHaveBeenCalled();
  });

  it("пустой ответ при догоне: «silent», пустой пузырь не рисуется", async () => {
    const s = setup({
      listen: vi.fn(async () => ({ reply: "  " })) as never,
    });

    const outcome = await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(outcome).toBe("silent");
    expect(s.appendMessage).not.toHaveBeenCalled();
    expect(s.recordCall).not.toHaveBeenCalled();
  });

  it("текст в кадрах при догоне: пустой reply — обычный ответ", async () => {
    const s = setup({
      listen: vi.fn(
        async (
          _agent: Agent,
          _key: string,
          request: { events?: { onDelta?: (id: string, chunk: string) => void } },
        ) => {
          request.events?.onDelta?.("srv-1", "кусок");
          return { reply: "" };
        },
      ) as never,
    });

    const outcome = await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(outcome).toBe("answered");
  });

  it("длительность считается от последней реплики пользователя", async () => {
    const s = setup();
    vi.useFakeTimers();
    vi.setSystemTime(5_000);

    await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(s.appendMessage).toHaveBeenCalledWith(
      "s1",
      "assistant",
      "ответ",
      undefined,
      [],
      4_000,
      "srv-1",
      "a1",
      undefined,
      undefined,
    );
    vi.useRealTimers();
  });

  it("озвучка включается только для видимого диалога и непустого ответа", async () => {
    const s = setup({ autoSpeak: ref(true) });

    await s.api.listenTurn(session(), agent(), history, 1_000);
    expect(s.speak).toHaveBeenCalledWith("m-new", "ответ");

    const other = setup({ autoSpeak: ref(true), activeSessionId: ref("s2") });
    await other.api.listenTurn(session(), agent(), history, 1_000);
    expect(other.speak).not.toHaveBeenCalled();
  });

  it("finally снимает «печатает» и стрим даже при ошибке", async () => {
    const s = setup({
      listen: vi.fn(async () => {
        throw new Error("сеть");
      }) as never,
    });

    await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(s.patchTurn).toHaveBeenCalledWith("s1", { typing: false, streaming: "" });
  });

  it("кадры в эфире, но ответа нет — «alive», ход живой", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onDelta?.("srv-1", "половина");
        throw new Error("таймаут");
      }) as never,
    });

    const outcome = await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(outcome).toBe("alive");
    expect(s.appendStream).toHaveBeenCalledWith("s1", "половина");
  });

  it("сервер сказал «хода нет» — «silent», даже если кадры были", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onDelta?.("srv-1", "мысль");
        throw Object.assign(new Error("нет хода"), { code: "no_active_turn" });
      }) as never,
    });

    expect(await s.api.listenTurn(session(), agent(), history, 1_000)).toBe("silent");
  });

  it("resume сказал «не активно» — «silent», реплику надо повторить", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onTurnState?.({ active: false, frames: 0 });
        throw new Error("таймаут");
      }) as never,
    });

    expect(await s.api.listenTurn(session(), agent(), history, 1_000)).toBe("silent");
  });

  it("пассивный догон не показывает плашку связи", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onLinkState?.("restored");
        throw new Error("таймаут");
      }) as never,
    });

    await s.api.listenTurn(session(), agent(), history, 1_000, undefined, true);

    expect(s.showNotice).not.toHaveBeenCalled();
  });

  it("живой догон показывает плашку восстановления и тишину в чужом диалоге", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onLinkState?.("restored");
        throw new Error("таймаут");
      }) as never,
    });

    await s.api.listenTurn(session(), agent(), history, 1_000);
    expect(s.showNotice).toHaveBeenCalledWith("chat.link.restored", 4_000);

    const other = setup({
      activeSessionId: ref("s2"),
      listen: vi.fn(async (_a, _k, request) => {
        request.events?.onLinkState?.("reconnecting");
        throw new Error("таймаут");
      }) as never,
    });
    await other.api.listenTurn(session(), agent(), history, 1_000);
    expect(other.showNotice).not.toHaveBeenCalled();
  });

  it("удаление сообщения на сервере отражается в истории", async () => {
    const s = setup({
      listen: vi.fn(async (_a, _k, request) => {
        await request.events?.onDelete?.("srv-9");
        throw new Error("таймаут");
      }) as never,
    });

    await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(s.removeMessageByServerId).toHaveBeenCalledWith("s1", "srv-9");
  });

  it("ответ, который уже есть в истории, догон второй раз не добавляет", async () => {
    const already = [
      ...history,
      message("m-old", { serverId: "srv-1", content: "ответ" }),
    ];
    const s = setup();

    const outcome = await s.api.listenTurn(session(), agent(), already, 1_000);

    expect(outcome).toBe("answered");
    expect(s.appendMessage).not.toHaveBeenCalled();
  });

  it("текст ответа хранится через токены диалога", async () => {
    const s = setup({ storedContent: vi.fn(() => "⟦текст⟧") });

    await s.api.listenTurn(session(), agent(), history, 1_000);

    expect(s.storedContent).toHaveBeenCalledWith("ответ", expect.objectContaining({ id: "s1" }));
  });
});
