import { describe, expect, it } from "vitest";
import { engageMemberNames, rowDetailLine } from "./row-detail";

const names: Record<string, string> = {
  helper: "Helper",
  writer: "Writer",
};

describe("rowDetailLine", () => {
  it("место и состав стоят через точку", () => {
    expect(rowDetailLine("Это устройство", ["Helper", "Writer"])).toBe("Это устройство · Helper, Writer");
  });

  it("без состава на второй строке остаётся место", () => {
    expect(rowDetailLine("Офис", [])).toBe("Офис");
  });
});

describe("engageMemberNames", () => {
  it("берёт имена из списка «Можно звать»", () => {
    expect(
      engageMemberNames([{ memberId: "helper" }, { memberId: "writer" }], "helper", (id) => names[id]),
    ).toEqual(["Helper", "Writer"]);
  });

  it("у старого чата без перечня показывает агента сессии", () => {
    expect(engageMemberNames(undefined, "helper", (id) => names[id])).toEqual(["Helper"]);
  });

  it("пустой перечень никого не подставляет", () => {
    expect(engageMemberNames([], "helper", (id) => names[id])).toEqual([]);
  });
});
