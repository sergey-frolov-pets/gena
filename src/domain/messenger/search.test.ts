import { describe, expect, it } from "vitest";
import { LOCAL_PLACE_ID } from "./place";
import { chatRoomId, projectRoomId } from "./room";
import { searchLocal } from "./search";

const sessions = [
  {
    id: "s1",
    title: "Пенсия",
    updatedAt: 2,
  },
  {
    id: "s2",
    title: "Серверный проект",
    projectId: "p1",
    serverId: "remote-1",
    serverRef: "srv1",
    updatedAt: 5,
  },
];

describe("searchLocal", () => {
  it("пустой запрос ничего не открывает", () => {
    expect(searchLocal(sessions, [], "   ")).toEqual([]);
  });

  it("находит диалог по названию и знает его место", () => {
    const hits = searchLocal(sessions, [], "пенс");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.sessionId).toBe("s1");
    expect(hits[0]?.messageId).toBeNull();
    expect(hits[0]?.place).toEqual({ kind: "local", placeId: LOCAL_PLACE_ID });
    expect(hits[0]?.room.id).toBe(chatRoomId("s1"));
  });

  it("находит фразу в сообщении и открывает комнату проекта", () => {
    const hits = searchLocal(sessions, [
      { id: "m1", sessionId: "s2", content: "срок вклада заканчивается в марте" },
    ], "вклада");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.messageId).toBe("m1");
    expect(hits[0]?.room.id).toBe(projectRoomId("p1"));
    expect(hits[0]?.place).toEqual({
      kind: "server",
      placeId: "srv1",
      remoteSessionId: "remote-1",
    });
    expect(hits[0]?.snippet).toContain("вклада");
  });

  it("не ищет значение, которого нет в сохранённом тексте маски", () => {
    const hits = searchLocal(
      [{ id: "s3", title: "Защищённый", updatedAt: 1 }],
      [{ id: "m2", sessionId: "s3", content: "открыл ⟦вклад⟧ на год" }],
      "ВТБ",
    );
    expect(hits).toEqual([]);
  });

  it("мысли и вызовы инструментов в поиск не попадают", () => {
    const hits = searchLocal(sessions, [
      { id: "m3", sessionId: "s1", content: "секретная мысль про пенсию", kind: "thought" },
      { id: "m4", sessionId: "s1", content: "tool пенсия", kind: "tool_calls" },
    ], "секретная");
    expect(hits).toEqual([]);
  });
});
