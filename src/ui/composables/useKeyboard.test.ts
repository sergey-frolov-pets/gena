import { describe, expect, it, vi } from "vitest";
import { useComposerKeys, useEscapeKey } from "./useKeyboard";

function key(init: Partial<KeyboardEvent> & { key: string }) {
  const preventDefault = vi.fn();
  return { preventDefault, event: { ...init, preventDefault } as unknown as KeyboardEvent };
}

describe("useComposerKeys", () => {
  it("простой Enter — перенос строки, без отправки", () => {
    const onSend = vi.fn();
    const onLineBreak = vi.fn();
    const { onComposerKey } = useComposerKeys({ onSend, onLineBreak });
    const { event, preventDefault } = key({ key: "Enter" });
    onComposerKey(event);
    expect(onLineBreak).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("Shift+Enter отправляет реплику", () => {
    const onSend = vi.fn();
    const onLineBreak = vi.fn();
    const { onComposerKey } = useComposerKeys({ onSend, onLineBreak });
    const { event, preventDefault } = key({ key: "Enter", shiftKey: true });
    onComposerKey(event);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onLineBreak).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+Enter отправляет, остальные клавиши игнорируются", () => {
    const onSend = vi.fn();
    const { onComposerKey } = useComposerKeys({ onSend });
    onComposerKey(key({ key: "Enter", ctrlKey: true }).event);
    onComposerKey(key({ key: "a" }).event);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("Escape закрывает подсказку токена и не уходит дальше", () => {
    const onSend = vi.fn();
    const onEscape = vi.fn(() => true);
    const { onComposerKey } = useComposerKeys({ onSend, onEscape });
    const { event, preventDefault } = key({ key: "Escape" });
    onComposerKey(event);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("Escape без открытой подсказки ничего не перехватывает", () => {
    const { onComposerKey } = useComposerKeys({
      onEscape: () => false,
      onSend: vi.fn(),
    });
    const { event, preventDefault } = key({ key: "Escape" });
    onComposerKey(event);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});

describe("useEscapeKey", () => {
  it("реагирует только на Escape и только когда активен", () => {
    const handler = vi.fn();
    let active = true;
    const { onGlobalKey } = useEscapeKey(handler, () => active);

    onGlobalKey(key({ key: "a" }).event);
    expect(handler).not.toHaveBeenCalled();

    onGlobalKey(key({ key: "Escape" }).event);
    expect(handler).toHaveBeenCalledTimes(1);

    active = false;
    onGlobalKey(key({ key: "Escape" }).event);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
