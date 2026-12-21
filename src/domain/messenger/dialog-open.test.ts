import { describe, expect, it } from "vitest";
import { dialogOpenContract } from "./dialog-open";
import { LOCAL_PLACE_ID } from "./place";
import { chatRoomId, projectRoomId } from "./room";

describe("dialogOpenContract", () => {
  it("локальный чат открывается с агентом, пином и масками", () => {
    expect(
      dialogOpenContract({
        id: "s1",
        agentId: "a1",
        pinned: true,
        tokenMode: true,
      }),
    ).toEqual({
      sessionId: "s1",
      agentId: "a1",
      place: { kind: "local", placeId: LOCAL_PLACE_ID },
      room: { id: chatRoomId("s1"), kind: "chat", projectId: null, sessionId: "s1" },
      roomKind: "chat",
      projectId: null,
      pinned: true,
      tokenMode: true,
      continuation: null,
    });
  });

  it("серверный диалог проекта сохраняет место, комнату и гостевой режим", () => {
    const opened = dialogOpenContract({
      id: "s2",
      agentId: "a1",
      projectId: "p3",
      serverId: "remote-4",
      serverRef: "srv1",
      continuation: "view",
    });
    expect(opened.place).toEqual({
      kind: "server",
      placeId: "srv1",
      remoteSessionId: "remote-4",
    });
    expect(opened.room.id).toBe(projectRoomId("p3"));
    expect(opened.roomKind).toBe("project");
    expect(opened.continuation).toBe("view");
    expect(opened.pinned).toBe(false);
    expect(opened.tokenMode).toBe(false);
  });
});
