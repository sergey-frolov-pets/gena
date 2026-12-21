// @vitest-environment jsdom
/**
 * Smoke-тест вынесенной ленты: компонент монтируется по-настоящему, окно,
 * стартеры и блок мыслей на месте, действия уходят наружу событиями.
 * Нужен, чтобы перенос разметки из ChatView не разошёлся с поведением.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { TranslateFn } from "@/i18n/types";
import type { Message } from "@/storage/types";
import MessageFeed from "./MessageFeed.vue";

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as unknown as TranslateFn;

function message(id: string, role: Message["role"], content = "текст"): Message {
  return { id, sessionId: "s1", role, content, createdAt: 1 } as Message;
}

function factory(overrides: Record<string, unknown> = {}) {
  return mount(MessageFeed, {
    props: {
      renderedFeed: [],
      hiddenCount: 0,
      lastIndex: -1,
      total: 0,
      liveKey: "live",
      t,
      roleLabel: () => "Агент",
      agentRoleLabel: () => "Агент",
      messageClock: () => "12:00",
      messageElapsed: () => "",
      turnThoughts: () => [],
      turnThoughtText: () => "",
      thoughtExpanded: () => false,
      markedContent: (text: string) => text,
      displayContent: (text: string) => text,
      spokenContent: (text: string) => text,
      imagesOf: () => [],
      filesOf: () => [],
      mdHtml: (text: string) => text,
      uiLabels: {},
      liveStreaming: "",
      liveThoughtText: "",
      liveThoughts: [],
      liveClock: "",
      liveElapsed: "",
      liveTyping: false,
      typingLabel: "печатает",
      composerDisabled: false,
      emptyContext: { project: null, server: null },
      occurrenceMessageId: null,
      copiedId: null,
      speakingId: null,
      speechAvailable: false,
      busy: false,
      ...overrides,
    },
    global: {
      directives: { tip: {}, longpress: {} },
      stubs: { MessageBubble: true },
    },
  });
}

describe("MessageFeed (smoke)", () => {
  it("пустой диалог показывает три стартера", async () => {
    const wrapper = factory();
    const starters = wrapper.findAll(".chat-panel__starter");
    expect(starters).toHaveLength(3);
    await starters[1].trigger("click");
    expect(wrapper.emitted("starter")?.[0]).toEqual([2]);
  });

  it("пустой диалог с проектом и сервером показывает контекст над текстом", () => {
    const wrapper = factory({
      emptyContext: { project: { name: "Гена", color: "rgb(1, 2, 3)" }, server: "srv-1" },
    });
    const project = wrapper.find(".chat-panel__empty-project");
    expect(project.text()).toContain("project.title");
    expect(project.text()).toContain("«Гена»");
    expect(project.text()).toContain("chat.serverSessionPick");
    expect(project.text()).toContain("«srv-1»");
    const dot = wrapper.find(".chat-panel__empty-dot");
    expect(dot.exists()).toBe(true);
    expect(dot.attributes("style")).toContain("rgb(1, 2, 3)");
  });

  it("пустой диалог без проекта и сервера показывает «нет проекта»", () => {
    const wrapper = factory({ emptyContext: { project: null, server: null } });
    expect(wrapper.find(".chat-panel__empty-none").text()).toBe("project.none");
    expect(wrapper.find(".chat-panel__empty-dot").exists()).toBe(false);
  });

  it("канал и быстрый вопрос не подписывают пустую ленту проектом", () => {
    const wrapper = factory({
      emptyContext: { project: null, server: null },
      hideEmptyProject: true,
    });
    expect(wrapper.find(".chat-panel__empty-project").exists()).toBe(false);
    expect(wrapper.text()).toContain("chat.messagesEmpty");
  });

  it("кнопка «показать раньше» сообщает наружу", async () => {
    const wrapper = factory({ hiddenCount: 120, renderedFeed: [{ message: message("m1", "user"), index: 120 }], total: 121, lastIndex: 120 });
    const button = wrapper.find(".chat-panel__earlier-btn");
    expect(button.text()).toContain("chat.showEarlier");
    await button.trigger("click");
    expect(wrapper.emitted("earlier")).toHaveLength(1);
  });

  it("блок мыслей раскрывается наружу и считает мысли", async () => {
    const entry = { message: message("m2", "assistant"), index: 0 };
    const wrapper = factory({
      total: 1,
      lastIndex: 0,
      renderedFeed: [entry],
      turnThoughtText: () => "думаю",
      turnThoughts: () => [message("t1", "assistant"), message("t2", "assistant")],
    });
    expect(wrapper.find(".chat-panel__thought-count").text()).toBe("2");
    await wrapper.find(".chat-panel__thought-toggle").trigger("click");
    expect(wrapper.emitted("toggle-thought")?.[0]).toEqual(["m2"]);
    expect(wrapper.emitted("thought-tap")).toBeTruthy();
  });

  it("живой ответ и «печатает» видны, когда пришли пропсами", () => {
    const wrapper = factory({ liveStreaming: "готовлю ответ", liveTyping: true });
    expect(wrapper.find(".chat-panel__message--assistant").text()).toContain("готовлю ответ");
    expect(wrapper.find(".chat-panel__thinking").text()).toContain("печатает");
    expect(wrapper.find(".chat-panel__empty").exists()).toBe(false);
  });

  it("сообщения рендерятся через пузырь", () => {
    const wrapper = factory({
      total: 2,
      lastIndex: 1,
      renderedFeed: [
        { message: message("m1", "user"), index: 0 },
        { message: message("m2", "assistant"), index: 1 },
      ],
    });
    expect(wrapper.findAll("message-bubble-stub")).toHaveLength(2);
  });
});
