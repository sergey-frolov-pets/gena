import { describe, expect, it } from "vitest";
import { draftProjectId, shouldStartDraft } from "./draft-session";

/**
 * Проект новых сессий. Баг 01.12.2026: выбранный в шапке проект не задавал
 * контекст — новый диалог уходил без проекта или в проект старого диалога.
 */
describe("проект нового диалога", () => {
  it("экрана диалога нет — первую реплику пишем в выбранный проект", () => {
    expect(draftProjectId(null, "p1")).toBe("p1");
  });

  it("открыт диалог — продолжаем его проект, а не проект из шапки", () => {
    expect(draftProjectId("p2", "p1")).toBe("p2");
  });

  it("ничего не выбрано — диалог без проекта", () => {
    expect(draftProjectId(null, null)).toBeUndefined();
    expect(draftProjectId(undefined, undefined)).toBeUndefined();
  });
});

describe("нужен ли новый диалог после выбора проекта в шапке", () => {
  it("открыт диалог из другого проекта — начинаем новый", () => {
    expect(shouldStartDraft("p2", "p1", true)).toBe(true);
  });

  it("открыт диалог того же проекта — остаёмся в нём", () => {
    expect(shouldStartDraft("p1", "p1", true)).toBe(false);
  });

  it("выбрали «Без проекта» при диалоге из проекта — начинаем новый", () => {
    expect(shouldStartDraft("p1", null, true)).toBe(true);
  });

  it("проект уже активен, но открыт диалог другого — всё равно новый", () => {
    // Раньше здесь был ранний выход `id === activeProjectId` и ничего не происходило.
    expect(shouldStartDraft("p2", "p1", true)).toBe(true);
    expect(shouldStartDraft(null, null, true)).toBe(false);
  });

  it("экрана диалога нет — отдельный новый экран не нужен", () => {
    expect(shouldStartDraft(null, "p1", false)).toBe(false);
  });
});
