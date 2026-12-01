// @vitest-environment jsdom
/**
 * Жест по выделению: флаг пальца, отложенные проверки, закрытие плашек.
 * Модуль вынесен из ChatView — тест держит поведение без экрана и сети.
 */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSelectionGesture, type SelectionGestureDeps } from "./useSelectionGesture";

function setup(overrides: Partial<SelectionGestureDeps> = {}) {
  const composerEl = ref<HTMLTextAreaElement | null>(null);
  const calls = {
    select: 0,
    feedSelect: 0,
    closeFieldPick: 0,
    closeChatPick: 0,
    clearSelection: 0,
    clearFeedSelection: 0,
    finishOccurrences: 0,
    holdVoiceSend: 0,
  };

  const gesture = useSelectionGesture({
    composerEl: () => composerEl.value,
    measuring: () => false,
    onSelect: () => {
      calls.select += 1;
    },
    onFeedSelect: () => {
      calls.feedSelect += 1;
    },
    closeFieldPick: () => {
      calls.closeFieldPick += 1;
    },
    closeChatPick: () => {
      calls.closeChatPick += 1;
    },
    clearSelection: () => {
      calls.clearSelection += 1;
    },
    clearFeedSelection: () => {
      calls.clearFeedSelection += 1;
    },
    finishOccurrences: () => {
      calls.finishOccurrences += 1;
    },
    holdVoiceSend: () => {
      calls.holdVoiceSend += 1;
    },
    ...overrides,
  });

  return { gesture, calls, composerEl };
}

/** Поле ввода из моков: нужны только смещения выделения. */
function field(start: number, end: number): HTMLTextAreaElement {
  return { selectionStart: start, selectionEnd: end } as HTMLTextAreaElement;
}

describe("useSelectionGesture", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("выделение видно по полю, без поля — нет", () => {
    const { gesture, composerEl } = setup();
    expect(gesture.hasComposerSelection()).toBe(false);

    composerEl.value = field(3, 7);
    expect(gesture.hasComposerSelection()).toBe(true);

    composerEl.value = field(7, 7);
    expect(gesture.hasComposerSelection()).toBe(false);
  });

  it("палец на поле: жест помечен, голосовая отправка отложена", () => {
    const { gesture, calls } = setup();
    gesture.onPointerDown();
    expect(gesture.isPointerDown()).toBe(true);
    expect(calls.holdVoiceSend).toBe(1);

    gesture.onPointerUp();
    expect(gesture.isPointerDown()).toBe(false);
  });

  it("отпускание разбирает выделение дважды: коротко и с запасом", () => {
    const { gesture, calls } = setup();
    gesture.release();

    vi.advanceTimersByTime(40);
    expect(calls.select).toBe(1);
    vi.advanceTimersByTime(140);
    expect(calls.select).toBe(2);
  });

  it("повторный жест сбрасывает прошлый таймер", () => {
    const { gesture, calls } = setup();
    gesture.selectSoon();
    vi.advanceTimersByTime(20);
    gesture.selectSoon();
    vi.advanceTimersByTime(20);
    expect(calls.select).toBe(0);
    vi.advanceTimersByTime(20);
    expect(calls.select).toBe(1);
  });

  it("смена выделения в документе: поле в фокусе или лента", () => {
    const { gesture, calls, composerEl } = setup();
    const el = document.createElement("textarea");
    document.body.append(el);
    composerEl.value = el;

    gesture.onDocSelectionChange();
    expect(calls.feedSelect).toBe(1);

    el.focus();
    gesture.onDocSelectionChange();
    vi.advanceTimersByTime(40);
    expect(calls.select).toBe(1);
    expect(calls.feedSelect).toBe(1);

    el.remove();
  });

  it("замер высоты поля не разбирает выделение", () => {
    const { gesture, calls } = setup({ measuring: () => true });
    gesture.onDocSelectionChange();
    vi.advanceTimersByTime(200);
    expect(calls.select).toBe(0);
    expect(calls.feedSelect).toBe(0);
  });

  it("закрытие плашек и плашки выделения — полный сброс", () => {
    const { gesture, calls } = setup();
    gesture.hidePicks();
    expect(calls.closeFieldPick).toBe(1);
    expect(calls.closeChatPick).toBe(1);

    gesture.dismiss();
    expect(calls.clearSelection).toBe(1);
    expect(calls.clearFeedSelection).toBe(1);
    expect(calls.finishOccurrences).toBe(1);
  });

  it("уход со страницы снимает отложенные проверки", () => {
    const { gesture, calls } = setup();
    gesture.release();
    gesture.dispose();
    vi.advanceTimersByTime(500);
    expect(calls.select).toBe(0);
    expect(gesture.isPointerDown()).toBe(false);
  });
});
