import { describe, expect, it } from "vitest";
import { lastTurnMessage, replyMark } from "./reply-mark";

describe("replyMark", () => {
  it("последняя реплика человека без ответа помечается как без ответа", () => {
    expect(
      replyMark(
        [
          { role: "user", createdAt: 1 },
          { role: "assistant", kind: "thought", createdAt: 2 },
        ],
        false,
        2,
      ),
    ).toBe("unanswered");
  });

  it("пока модель отвечает, пометки нет", () => {
    expect(replyMark([{ role: "user", createdAt: 1 }], true, 0)).toBeNull();
  });

  it("ответ новее отметки прочтения — новый ответ", () => {
    expect(replyMark([{ role: "assistant", createdAt: 5 }], false, 4)).toBe("unread");
  });

  it("уже открытый ответ пометки не получает", () => {
    expect(replyMark([{ role: "assistant", createdAt: 5 }], false, 5)).toBeNull();
  });

  it("без отметки прочтения старый ответ не считается новым", () => {
    expect(replyMark([{ role: "assistant", createdAt: 5 }], false, null)).toBeNull();
  });

  it("служебные сообщения хода последней репликой не становятся", () => {
    expect(
      lastTurnMessage([
        { role: "user", createdAt: 1 },
        { role: "assistant", kind: "tool_calls", createdAt: 2 },
        { role: "system", createdAt: 3 },
      ])?.createdAt,
    ).toBe(1);
  });
});
