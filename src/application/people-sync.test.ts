import { describe, expect, it } from "vitest";
import { peopleMessagesToAdd } from "./people-sync";

describe("peopleMessagesToAdd", () => {
  it("добавляет чужое сообщение и не дублирует уже известное", () => {
    const remote = [
      {
        id: "pmsg-1",
        roomId: "room-1",
        authorId: "person-anna",
        authorName: "Анна",
        content: "смена началась",
        createdAt: 1,
      },
      {
        id: "pmsg-2",
        roomId: "room-1",
        authorId: "person:owner",
        authorName: "Владелец",
        content: "принял",
        createdAt: 2,
      },
    ];
    const add = peopleMessagesToAdd(
      [{ role: "user", content: "принял" }],
      remote,
      new Set(["person:owner"]),
    );
    expect(add.map((item) => item.id)).toEqual(["pmsg-1"]);
  });
});
