import { describe, expect, it } from "vitest";
import type { Message } from "@/domain/message";
import { groupMessagesBySession, messagesOfSession } from "./messages-by-session";

function message(id: string, sessionId: string, createdAt: number): Message {
  return { id, sessionId, role: "user", content: id, createdAt };
}

describe("groupMessagesBySession", () => {
  it("собирает сообщения диалога по времени, а не в порядке записи", () => {
    const grouped = groupMessagesBySession([
      message("b", "sess-1", 3),
      message("a", "sess-1", 1),
      message("c", "sess-2", 2),
    ]);
    expect(messagesOfSession(grouped, "sess-1").map((item) => item.id)).toEqual(["a", "b"]);
    expect(messagesOfSession(grouped, "sess-2").map((item) => item.id)).toEqual(["c"]);
  });

  it("для диалога без сообщений отдаёт пустой список", () => {
    const grouped = groupMessagesBySession([message("a", "sess-1", 1)]);
    expect(messagesOfSession(grouped, "sess-missing")).toEqual([]);
  });

  it("при одном времени ставит раньше сообщение с меньшим id", () => {
    const grouped = groupMessagesBySession([
      message("m2", "sess-1", 5),
      message("m1", "sess-1", 5),
    ]);
    expect(messagesOfSession(grouped, "sess-1").map((item) => item.id)).toEqual(["m1", "m2"]);
  });
});
