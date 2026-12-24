import { describe, expect, it } from "vitest";
import { LIST_GROUP_NONE, LIST_GROUP_PLACE, groupList } from "./list-group";

describe("groupList", () => {
  it("без группировки оставляет строки одним блоком", () => {
    const groups = groupList(["a", "b"], LIST_GROUP_NONE, (item) => item, (key) => key);
    expect(groups).toEqual([{ key: LIST_GROUP_NONE, title: "", items: ["a", "b"] }]);
  });

  it("собирает строки по месту и сохраняет порядок появления", () => {
    const rows = [
      { id: "chat-1", place: "local" },
      { id: "chat-2", place: "server" },
      { id: "chat-3", place: "local" },
    ];
    const groups = groupList(
      rows,
      LIST_GROUP_PLACE,
      (row) => row.place,
      (key) => (key === "local" ? "Это устройство" : "Сервер"),
    );
    expect(groups.map((group) => group.title)).toEqual(["Это устройство", "Сервер"]);
    expect(groups[0]?.items.map((row) => row.id)).toEqual(["chat-1", "chat-3"]);
    expect(groups[1]?.items.map((row) => row.id)).toEqual(["chat-2"]);
  });
});
