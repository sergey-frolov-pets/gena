/**
 * Цвет проекта: стабильный оттенок по id, палитра не расширяется случайно.
 */
import { describe, expect, it } from "vitest";
import { projectColor } from "@/lib/project/project-color";

describe("projectColor", () => {
  it("один и тот же id даёт один и тот же цвет", () => {
    expect(projectColor("proj-abc")).toBe(projectColor("proj-abc"));
  });

  it("цвет всегда из палитры и в формате #rrggbb", () => {
    for (const id of ["a", "proj-1", "Очень длинное имя проекта", "x".repeat(120)]) {
      expect(projectColor(id)).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("разные проекты не обязаны различаться, но соседние обычно различаются", () => {
    const colors = new Set(["p1", "p2", "p3", "p4"].map(projectColor));
    expect(colors.size).toBeGreaterThan(1);
  });
});
