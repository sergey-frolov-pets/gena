import { describe, expect, it } from "vitest";
import { relocatePlaces, relocateProjects, relocateTargetAllowed } from "./relocate";

const places = [
  { id: "local", title: "Это устройство" },
  { id: "srv1", title: "Офис" },
  { id: "srv2", title: "Склад" },
];

describe("relocatePlaces", () => {
  it("локальный чат можно отправить в любое место", () => {
    expect(relocatePlaces(places, "local", false).map((place) => place.id)).toEqual([
      "local",
      "srv1",
      "srv2",
    ]);
  });

  it("серверная комната остаётся на своём сервере", () => {
    expect(relocatePlaces(places, "srv1", true).map((place) => place.id)).toEqual(["srv1"]);
  });
});

describe("relocateProjects", () => {
  it("показывает только проекты выбранного места", () => {
    const projects = [
      { id: "local-proj" },
      { id: "office", serverId: "srv1" },
    ];
    expect(relocateProjects(projects, "local").map((project) => project.id)).toEqual(["local-proj"]);
    expect(relocateProjects(projects, "srv1").map((project) => project.id)).toEqual(["office"]);
  });
});

describe("relocateTargetAllowed", () => {
  it("проект чужого места не подходит", () => {
    expect(relocateTargetAllowed("local", { id: "office", serverId: "srv1" }, "local", false)).toBe(false);
    expect(relocateTargetAllowed("srv1", { id: "office", serverId: "srv1" }, "local", false)).toBe(true);
    expect(relocateTargetAllowed("local", null, "srv1", true)).toBe(false);
  });
});
