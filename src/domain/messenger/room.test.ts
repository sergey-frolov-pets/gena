import { describe, expect, it } from "vitest";
import { chatRoomId, projectRoomId, roomOfSession } from "./room";

describe("roomOfSession", () => {
  it("сессия проекта открывается комнатой проекта", () => {
    expect(roomOfSession({ id: "s1", projectId: "p1" })).toEqual({
      id: projectRoomId("p1"),
      kind: "project",
      projectId: "p1",
      sessionId: "s1",
    });
  });

  it("сессия без проекта остаётся чатом этой сессии", () => {
    expect(roomOfSession({ id: "s2" })).toEqual({
      id: chatRoomId("s2"),
      kind: "chat",
      projectId: null,
      sessionId: "s2",
    });
  });

  it("сохранённая комната важнее вывода из сессии", () => {
    expect(
      roomOfSession(
        { id: "s3", projectId: "p1" },
        { id: "quick-1", kind: "quick", sessionId: "s3" },
      ),
    ).toEqual({
      id: "quick-1",
      kind: "quick",
      projectId: null,
      sessionId: "s3",
    });
  });
});
