import { describe, expect, it, vi } from "vitest";
import { computed, nextTick, ref } from "vue";
import { FEED_WINDOW } from "@/domain/turn/draft";
import type { Message } from "@/storage/types";
import { useFeedScroll } from "./useFeedScroll";

function message(id: number): Message {
  return {
    id: `m${id}`,
    sessionId: "s1",
    role: id % 2 === 0 ? "assistant" : "user",
    content: `текст ${id}`,
    createdAt: id,
  } as Message;
}

function scrollerMock(scrollHeight = 1000, clientHeight = 200) {
  return { scrollTop: 0, scrollHeight, clientHeight } as unknown as HTMLElement;
}

function setup(count = 100) {
  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  });
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 0));

  const messages = ref<Message[]>(Array.from({ length: count }, (_, i) => message(i)));
  const feed = computed(() => messages.value);
  const activeSessionId = ref<string | null>("s1");
  const scroller = ref<HTMLElement | null>(scrollerMock());
  const live = ref(false);
  const onScrolled = vi.fn();
  const scroll = useFeedScroll({
    feed,
    activeSessionId,
    scroller,
    live: () => live.value,
    feedSources: () => [messages.value, live.value],
    onScrolled,
  });
  return { messages, activeSessionId, scroller, live, onScrolled, scroll };
}

describe("useFeedScroll", () => {
  it("показывает последнее окно ленты со сквозными индексами", () => {
    const { scroll } = setup(100);
    expect(scroll.renderedFeed.value).toHaveLength(FEED_WINDOW);
    expect(scroll.renderedFeed.value[0].index).toBe(100 - FEED_WINDOW);
    expect(scroll.hiddenCount.value).toBe(100 - FEED_WINDOW);
  });

  it("короткая лента целиком в окне", () => {
    const { scroll } = setup(10);
    expect(scroll.renderedFeed.value).toHaveLength(10);
    expect(scroll.hiddenCount.value).toBe(0);
  });

  it("«показать раньше» расширяет окно на шаг", () => {
    const { scroll } = setup(200);
    scroll.showEarlier();
    expect(scroll.renderedFeed.value).toHaveLength(FEED_WINDOW * 2);
    expect(scroll.hiddenCount.value).toBe(200 - FEED_WINDOW * 2);
  });

  it("смена диалога возвращает окно к последним сообщениям", async () => {
    const { scroll, activeSessionId } = setup(200);
    scroll.showEarlier();
    activeSessionId.value = "s2";
    await nextTick();
    expect(scroll.renderedFeed.value).toHaveLength(FEED_WINDOW);
  });

  it("скролл у низа держит низ, скролл вверх — отпускает", () => {
    const { scroll, scroller, onScrolled } = setup(100);
    scroller.value!.scrollTop = 800; // 1000 - 800 - 200 = 0 < 48
    scroll.onScroll();
    expect(scroll.stickBottom.value).toBe(true);
    expect(scroll.canJumpTop.value).toBe(true);

    scroller.value!.scrollTop = 0;
    scroll.onScroll();
    expect(scroll.stickBottom.value).toBe(false);
    expect(scroll.canJumpEnd.value).toBe(true);
    expect(onScrolled).toHaveBeenCalledTimes(2);
  });

  it("jumpToTop отпускает низ и уводит к началу", () => {
    const { scroll, scroller } = setup(100);
    scroll.jumpToTop();
    expect(scroll.stickBottom.value).toBe(false);
    expect(scroller.value!.scrollTop).toBe(0);
  });

  it("scrollToBottom(force) возвращает к низу даже из середины", async () => {
    const { scroll, scroller } = setup(100);
    scroll.jumpToTop();
    await scroll.scrollToBottom(true);
    expect(scroller.value!.scrollTop).toBe(scroller.value!.scrollHeight);
    expect(scroll.stickBottom.value).toBe(true);
  });

  it("scrollToBottom без force не тянет читателя, ушедшего вверх", async () => {
    const { scroll, scroller } = setup(100);
    scroll.jumpToTop();
    await scroll.scrollToBottom();
    expect(scroller.value!.scrollTop).toBe(0);
  });

  it("пустой контейнер не ломает пересчёт стрелок", () => {
    const { scroll, scroller } = setup(100);
    scroller.value = null;
    scroll.updateJumpHints();
    expect(scroll.jumpVisible.value).toBe(false);
  });
});
