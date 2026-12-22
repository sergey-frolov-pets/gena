import { describe, expect, it } from "vitest";
import {
  extractMermaid,
  nextQueueSpeaker,
  parseWorkflowScript,
  roleOrderFromDiagram,
  workflowPromptText,
  seatMember,
  workflowScriptText,
} from "./channel-roles";

const seats = [
  { roleId: "author", roleName: "Автор", memberIds: ["agent-1"] },
  { roleId: "editor", roleName: "Редактор", memberIds: ["person-1"] },
];

describe("очередь ролей канала", () => {
  it("после ответа автора говорит модель, которой человек передал роль", () => {
    const script = parseWorkflowScript(workflowScriptText(["author", "editor"]));
    expect(nextQueueSpeaker(script, seats, [], 0)).toBe("agent-1");
    expect(
      nextQueueSpeaker(script, seats, [{ personId: "person-1", roleId: "editor", memberId: "model-2" }], 1),
    ).toBe("model-2");
  });

  it("схема из ответа модели задаёт порядок ролей", () => {
    const diagram = extractMermaid("готово\n```mermaid\nflowchart TD\n  Автор --> Редактор\n```");
    expect(diagram).toContain("Автор --> Редактор");
    expect(roleOrderFromDiagram(diagram, seats)).toEqual(["author", "editor"]);
    expect(workflowPromptText({ seats, workflowText: "сначала черновик", diagram, order: ["author", "editor"] })).toContain(
      "Очередь ролей: Автор → Редактор",
    );
  });

  it("человек на роли остаётся, даже если роль уже была в составе", () => {
    const seated = seatMember(seats, "editor", "Редактор", "person-2");
    expect(seated.find((seat) => seat.roleId === "editor")?.memberIds).toEqual(["person-1", "person-2"]);
  });
});
