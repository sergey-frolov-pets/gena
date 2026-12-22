import { describe, expect, it } from "vitest";
import { LOCAL_PLACE_ID } from "./place";
import { recentFeed } from "./recent";
import type { Room } from "./room";

const channel: Room = {
  id: "channel-1",
  placeId: "srv1",
  kind: "channel",
  title: "Команда",
  pinned: true,
  createdAt: 1,
  updatedAt: 9,
};

describe("recentFeed", () => {
  it("закреплённые чаты и каналы стоят в избранном, места начинаются с устройства", () => {
    const feed = recentFeed(
      [
        { id: "s1", title: "Старый", updatedAt: 1 },
        { id: "s2", title: "Пин", pinned: true, updatedAt: 3, serverRef: "srv1", serverId: "remote-2" },
      ],
      [channel],
      [{ id: "srv1", name: "Офис" }],
      "Это устройство",
    );

    expect(feed.favorites.map((row) => row.id)).toEqual(["channel-1", "s2"]);
    expect(feed.recent.map((row) => row.id)).toEqual(["s1"]);
    expect(feed.favorites[1]?.place).toEqual({
      kind: "server",
      placeId: "srv1",
      remoteSessionId: "remote-2",
    });
    expect(feed.places.map((place) => place.id)).toEqual([LOCAL_PLACE_ID, "srv1"]);
    expect(feed.places[0]?.title).toBe("Это устройство");
  });

  it("сессия канала не стоит в недавних чатах второй строкой", () => {
    const feed = recentFeed(
      [{ id: "sess-channel", title: "Команда", updatedAt: 4 }],
      [{ ...channel, id: "channel-2", pinned: false, placeId: LOCAL_PLACE_ID, sessionId: "sess-channel" }],
      [],
      "Это устройство",
    );
    expect(feed.recent.map((row) => row.id)).toEqual(["channel-2"]);
    expect(feed.recent[0]?.kind).toBe("channel");
  });

  it("канал без своего проекта берёт проект сессии", () => {
    const feed = recentFeed(
      [{ id: "sess-channel", title: "Команда", updatedAt: 4, projectId: "sklad" }],
      [{ ...channel, id: "channel-3", pinned: false, placeId: LOCAL_PLACE_ID, sessionId: "sess-channel" }],
      [],
      "Это устройство",
    );
    expect(feed.recent).toHaveLength(1);
    expect(feed.recent[0]?.kind).toBe("channel");
    expect(feed.recent[0]?.room.kind).toBe("channel");
    expect(feed.recent[0]?.room.projectId).toBe("sklad");
  });

  it("комната чата не дублирует сессию", () => {
    const feed = recentFeed(
      [{ id: "s1", title: "Чат", updatedAt: 1 }],
      [{ ...channel, id: "s1", kind: "chat", pinned: false, placeId: LOCAL_PLACE_ID }],
      [],
      "Это устройство",
    );
    expect(feed.recent.map((row) => row.id)).toEqual(["s1"]);
    expect(feed.favorites).toEqual([]);
  });
});
