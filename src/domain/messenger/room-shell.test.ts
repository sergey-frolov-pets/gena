import { describe, expect, it } from "vitest";
import { showsProjectPanels, tabsForRoom } from "./room-shell";

describe("tabsForRoom", () => {
  it("проект открывает чат, артефакты и файлы", () => {
    expect(tabsForRoom("project")).toEqual(["chat", "artifacts", "files"]);
    expect(showsProjectPanels("project")).toBe(true);
  });

  it("быстрый вопрос и чат не показывают панели проекта", () => {
    expect(tabsForRoom("quick")).toEqual(["chat"]);
    expect(tabsForRoom("chat")).toEqual(["chat"]);
    expect(tabsForRoom("channel")).toEqual(["chat"]);
    expect(tabsForRoom("chat", true)).toEqual(["chat", "files"]);
    expect(tabsForRoom("channel", true)).toEqual(["chat"]);
    expect(showsProjectPanels("quick")).toBe(false);
    expect(showsProjectPanels(null)).toBe(false);
  });
});
