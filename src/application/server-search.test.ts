import { describe, expect, it } from "vitest";
import { hitFromServer, mergeSearchHits } from "./server-search";
import type { SearchHit } from "@/domain/messenger/search";

const localSession = {
  id: "local-1",
  title: "Вклад",
  serverId: "remote-1",
  serverRef: "srv-1",
  updatedAt: 5,
};

describe("серверный поиск", () => {
  it("локальная копия открывается своим id, а серверный дубль не повторяется", () => {
    const remote = hitFromServer("srv-1", {
      kind: "session",
      sessionId: "remote-1",
      messageId: "msg-9",
      title: "Вклад",
      snippet: "срок вклада",
      updatedAt: 5,
    }, [localSession]);
    expect(remote.sessionId).toBe("local-1");
    expect(remote.remoteMessageId).toBe("msg-9");

    const local: SearchHit = {
      sessionId: "local-1",
      messageId: "local-msg",
      place: { kind: "server", placeId: "srv-1", remoteSessionId: "remote-1" },
      room: { id: "chat:local-1", kind: "chat", projectId: null, sessionId: "local-1" },
      snippet: "срок вклада",
      updatedAt: 5,
      placeId: "srv-1",
      remoteSessionId: "remote-1",
      remoteMessageId: "msg-9",
    };
    expect(mergeSearchHits([local], [remote])).toHaveLength(1);
  });

  it("комната людей без локальной копии остаётся комнатой места", () => {
    const hit = hitFromServer("srv-1", {
      kind: "room",
      roomId: "room-1",
      messageId: "pm-1",
      title: "Смена",
      snippet: "маска ⟦клиент⟧",
      updatedAt: 8,
    }, []);
    expect(hit.peopleRoomId).toBe("room-1");
    expect(hit.snippet).toContain("⟦клиент⟧");
    expect(hit.snippet).not.toContain("секрет");
  });
});
