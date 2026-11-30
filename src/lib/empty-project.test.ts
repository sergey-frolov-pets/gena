import { describe, expect, it } from "vitest";
import { emptyProjectLabel } from "./empty-project";
import { colorOfProject } from "./project-color";
import type { Project } from "@/storage/types";

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Пенсионный портфель",
    createdAt: 1,
    updatedAt: 1,
    sessionIds: [],
    ...overrides,
  };
}

describe("emptyProjectLabel: подпись пустого диалога проекта", () => {
  it("диалог без проекта — подписи нет", () => {
    expect(emptyProjectLabel([project()], { projectId: undefined })).toBeNull();
    expect(emptyProjectLabel([project()], null)).toBeNull();
  });

  it("проект удалён на другом устройстве — подписи нет", () => {
    expect(emptyProjectLabel([], { projectId: "p1" })).toBeNull();
  });

  it("берёт имя проекта и цвет, выведенный из id", () => {
    expect(emptyProjectLabel([project()], { projectId: "p1" })).toEqual({
      name: "Пенсионный портфель",
      color: colorOfProject(project()),
    });
  });

  it("свой цвет проекта важнее выведенного", () => {
    const label = emptyProjectLabel([project({ color: "#123456" })], { projectId: "p1" });
    expect(label?.color).toBe("#123456");
  });

  it("имя из пробелов не показывается", () => {
    expect(emptyProjectLabel([project({ name: "   " })], { projectId: "p1" })).toBeNull();
  });

  it("чужой projectId не подставляет первый проект списка", () => {
    expect(emptyProjectLabel([project()], { projectId: "p2" })).toBeNull();
  });
});
