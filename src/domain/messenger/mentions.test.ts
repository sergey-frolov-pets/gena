import { describe, expect, it } from "vitest";
import {
  addressedModel,
  applyMention,
  mentionChoices,
  mentionQuery,
  mentionedModel,
  mentionedTargets,
  soleModel,
  type MentionTarget,
} from "./mentions";

const targets: MentionTarget[] = [
  { id: "person-anna", name: "Анна", kind: "person" },
  { id: "model-help", name: "Помощник", kind: "model" },
  { id: "agent-pico", name: "Помощник цеха", kind: "agent" },
];

describe("mentionQuery", () => {
  it("открывает набор после @ и не трогает почту", () => {
    expect(mentionQuery("скажи @По", 9)).toEqual({ start: 6, query: "По" });
    expect(mentionQuery("mail@host", 9)).toBeNull();
  });
});

describe("mentionChoices", () => {
  it("оставляет только имена этой комнаты с тем же началом", () => {
    expect(mentionChoices("Пом", targets).map((item) => item.id)).toEqual(["model-help", "agent-pico"]);
    expect(mentionChoices("Ан", targets).map((item) => item.name)).toEqual(["Анна"]);
  });
});

describe("applyMention", () => {
  it("подставляет полное имя", () => {
    expect(applyMention("эй @По", 6, "Помощник")).toEqual({ text: "эй @Помощник ", cursor: 13 });
  });
});

describe("mentionedModel", () => {
  it("зовёт модель только по @ и только из разрешённого перечня", () => {
    expect(mentionedTargets("@Анна, глянь", targets).map((item) => item.id)).toEqual(["person-anna"]);
    expect(mentionedModel("@Анна, глянь", targets, null)).toBeNull();
    expect(mentionedModel("@Помощник, посчитай", targets, new Set(["model-help"]))?.id).toBe("model-help");
    expect(mentionedModel("@Помощник, посчитай", targets, new Set(["agent-pico"]))).toBeNull();
    expect(mentionedModel("Помощник, посчитай", targets, null)).toBeNull();
  });

  it("длинное имя агента не путает с коротким именем модели", () => {
    expect(mentionedModel("@Помощник цеха, начни", targets, null)?.id).toBe("agent-pico");
  });
});

describe("soleModel", () => {
  it("находит единственную модель, даже если в комнате есть люди", () => {
    expect(soleModel(targets, new Set(["model-help"]))?.id).toBe("model-help");
    expect(soleModel(targets, null)).toBeNull();
  });
});

describe("addressedModel", () => {
  it("без @ зовёт единственную модель или агента", () => {
    expect(addressedModel("посчитай", targets, new Set(["model-help"]))?.id).toBe("model-help");
    expect(addressedModel("посчитай", targets, new Set(["agent-pico"]))?.id).toBe("agent-pico");
  });

  it("при двух моделях без @ никого не зовёт", () => {
    expect(addressedModel("посчитай", targets, null)).toBeNull();
  });

  it("явный @ и обращение к человеку не подменяют умолчанием", () => {
    expect(addressedModel("@Помощник, посчитай", targets, new Set(["model-help"]))?.id).toBe("model-help");
    expect(addressedModel("@Анна, глянь", targets, new Set(["model-help"]))).toBeNull();
    expect(addressedModel("@Помощник, посчитай", targets, new Set(["agent-pico"]))).toBeNull();
  });
});
