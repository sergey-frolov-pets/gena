// @vitest-environment jsdom
/**
 * Лента диалога: окно рендера, прилипание к низу и стрелки прокрутки.
 *
 * Элемент прокрутки подменяем объектом с тремя числами: композабл читает
 * только `scrollTop`, `scrollHeight` и `clientHeight`.
 */
import { nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/storage/types";
import { useChatFeed } from "./useChatFeed";

interface Scroller {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

function scroller(over: Partial<Scroller> = {}): Scroller & HTMLElement {
  return {
    scrollTop: over.scrollTop ?? 0,
    scrollHeight: over.scrollHeight ?? 1_000,
    clientHeight: over.clientHeight ?? 400,
  } as Scroller & HTMLElement;
}

function msg(id: string, over: Partial<Message> = {}): Message {
  return {
    id,
    sessionId: "s1",
    role: "user",
    content: id,
    createdAt: 0,
    kind: "text",
    ...over,
  } as Message;
}

function setup(
  options: { count?: number; messages?: Message[]; el?: Scroller & HTMLElement | null; session?: string } = {},
) {
  const count = options.count ?? 3;
  const messages = ref<Message[]>(
    options.messages ?? Array.from({ length: count }, (_, i) => msg(`m${i}`)),
  );
  const activeSessionId = ref<string | null>(options.session ?? "s1");
  const streaming = ref("");
  const typing = ref(false);
  const liftedId = ref<string | undefined>(undefined);
  const messagesEl = ref<HTMLElement | null>(options.el === null ? null : (options.el ?? scroller()));
  const scheduleChatPickPlace = vi.fn();

  const api = useChatFeed({
    messages,
    activeSessionId,
    streaming,
    typing,
    liftedId: () => liftedId.value,
    messagesEl,
    scheduleChatPickPlace,
  });

  return {
    api,
    messages,
    activeSessionId,
    streaming,
    typing,
    liftedId,
    messagesEl,
    scheduleChatPickPlace,
    el: messagesEl.value as Scroller & HTMLElement,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
    cb();
    return 0;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useChatFeed", () => {
  it("окно рендера — последние сообщения с сквозным индексом", () => {
    const s = setup({ count: 5 });
    expect(s.api.renderedFeed.value.map((e) => e.message.id)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
    expect(s.api.renderedFeed.value[0].index).toBe(0);
    expect(s.api.hiddenCount.value).toBe(0);
  });

  it("«показать раньше» расширяет окно на шаг", () => {
    const s = setup({ count: 200 });
    const step = s.api.renderedFeed.value.length;
    expect(step).toBeLessThan(200);
    expect(s.api.hiddenCount.value).toBe(200 - step);
    s.api.showEarlier();
    expect(s.api.renderedFeed.value.length).toBe(step * 2);
    expect(s.api.hiddenCount.value).toBe(200 - step * 2);
  });

  it("смена диалога возвращает окно к последним сообщениям", async () => {
    const s = setup({ count: 200 });
    s.api.showEarlier();
    const wide = s.api.renderedFeed.value.length;
    s.activeSessionId.value = "s2";
    await nextTick();
    expect(s.api.renderedFeed.value.length).toBeLessThan(wide);
  });

  it("сообщение, которое правится, в ленту не попадает", () => {
    const s = setup({ count: 3 });
    s.liftedId.value = "m1";
    expect(s.api.feed.value.map((m) => m.id)).toEqual(["m0", "m2"]);
  });

  it("вызовы инструментов из ленты убираются", () => {
    const s = setup({
      messages: [msg("m0"), msg("t1", { kind: "tool_calls" }), msg("m1")],
    });
    expect(s.api.feed.value.map((m) => m.id)).toEqual(["m0", "m1"]);
  });

  it("у низа — прилипание включено, после прокрутки вверх — нет", async () => {
    const s = setup({ el: scroller({ scrollTop: 600, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.onMessagesScroll();
    expect(s.api.stickBottom.value).toBe(true);

    s.el.scrollTop = 100;
    s.api.onMessagesScroll();
    expect(s.api.stickBottom.value).toBe(false);
  });

  it("прокрутка вверх показывает стрелку наверх, вниз — стрелку в конец", () => {
    const s = setup({ el: scroller({ scrollTop: 300, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.updateJumpHints();
    expect(s.api.canJumpTop.value).toBe(true);
    expect(s.api.canJumpEnd.value).toBe(true);
    expect(s.api.jumpVisible.value).toBe(true);

    s.el.scrollTop = 0;
    s.api.updateJumpHints();
    expect(s.api.canJumpTop.value).toBe(false);
    expect(s.api.canJumpEnd.value).toBe(true);
  });

  it("без элемента прокрутки стрелки спрятаны", () => {
    const s = setup({ el: null });
    s.api.updateJumpHints();
    expect(s.api.jumpVisible.value).toBe(false);
  });

  it("скролл ленты пересчитывает плашку токена", () => {
    const s = setup();
    s.api.onMessagesScroll();
    expect(s.scheduleChatPickPlace).toHaveBeenCalledTimes(1);
  });

  it("scrollToBottom без force не тянет вниз, если читатель ушёл наверх", async () => {
    const s = setup({ el: scroller({ scrollTop: 100, scrollHeight: 1_000, clientHeight: 400 }) });
    s.el.scrollTop = 100;
    s.api.onMessagesScroll();
    await s.api.scrollToBottom();
    expect(s.el.scrollTop).toBe(100);
  });

  it("scrollToBottom(force) возвращает к низу и включает прилипание", async () => {
    const s = setup({ el: scroller({ scrollTop: 100, scrollHeight: 1_000, clientHeight: 400 }) });
    s.el.scrollTop = 100;
    s.api.onMessagesScroll();
    await s.api.scrollToBottom(true);
    expect(s.api.stickBottom.value).toBe(true);
    expect(s.el.scrollTop).toBe(1_000);
  });

  it("scrollToBottom у низа догоняет низ после нового сообщения", async () => {
    const s = setup({ el: scroller({ scrollTop: 600, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.onMessagesScroll();
    s.el.scrollHeight = 1_400;
    await s.api.scrollToBottom();
    expect(s.el.scrollTop).toBe(1_400);
  });

  it("settleToBottom несколько вызовов подряд сводит к одному проходу", async () => {
    const s = setup({ el: scroller({ scrollTop: 600, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.onMessagesScroll();
    s.el.scrollHeight = 1_200;
    s.api.settleToBottom();
    s.api.settleToBottom();
    s.api.settleToBottom();
    expect(s.el.scrollTop).toBe(600);
    await vi.advanceTimersByTimeAsync(20);
    expect(s.el.scrollTop).toBe(1_200);
  });

  it("settleToBottom не дёргает ленту, если читатель не у низа", async () => {
    const s = setup({ el: scroller({ scrollTop: 100, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.onMessagesScroll();
    s.el.scrollHeight = 1_400;
    s.api.settleToBottom();
    await vi.advanceTimersByTimeAsync(20);
    expect(s.el.scrollTop).toBe(100);
  });

  it("стрим и печать подтягивают низ только у нижней границы", async () => {
    const s = setup({ el: scroller({ scrollTop: 600, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.onMessagesScroll();
    s.el.scrollHeight = 1_300;
    s.streaming.value = "печатает";
    await nextTick();
    await vi.advanceTimersByTimeAsync(20);
    expect(s.el.scrollTop).toBe(1_300);

    s.el.scrollTop = 100;
    s.api.onMessagesScroll();
    s.el.scrollHeight = 1_600;
    s.typing.value = true;
    await nextTick();
    await vi.advanceTimersByTimeAsync(20);
    expect(s.el.scrollTop).toBe(100);
  });

  it("jumpToTop уводит наверх и снимает прилипание", () => {
    const s = setup({ el: scroller({ scrollTop: 500, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.jumpToTop();
    expect(s.el.scrollTop).toBe(0);
    expect(s.api.stickBottom.value).toBe(false);
  });

  it("рост ленты пересчитывает стрелки", async () => {
    const s = setup({ el: scroller({ scrollTop: 500, scrollHeight: 1_000, clientHeight: 400 }) });
    s.api.updateJumpHints();
    expect(s.api.canJumpTop.value).toBe(true);
    s.el.scrollTop = 0;
    s.el.scrollHeight = 400;
    s.messages.value.push(msg("m9"));
    await nextTick();
    await nextTick();
    expect(s.api.canJumpTop.value).toBe(false);
    expect(s.api.canJumpEnd.value).toBe(false);
  });
});
