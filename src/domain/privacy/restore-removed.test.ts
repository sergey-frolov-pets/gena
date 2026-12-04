import { describe, expect, it } from "vitest";
import { restoreRemovedTokenNames } from "./restore-removed";

describe("restoreRemovedTokenNames", () => {
  it("заменяет удалённые имена на значения записей", () => {
    const text = "Привет, ⟦имя⟧ и ⟦город⟧";
    expect(
      restoreRemovedTokenNames(text, [
        { name: "имя", value: "Сергей" },
        { name: "город", value: "Тверь" },
      ]),
    ).toBe("Привет, Сергей и Тверь");
  });

  it("не трогает чужие токены", () => {
    const text = "⟦имя⟧ и ⟦сумма⟧";
    expect(restoreRemovedTokenNames(text, [{ name: "имя", value: "Анна" }])).toBe(
      "Анна и ⟦сумма⟧",
    );
  });

  it("берёт форму вхождения, если передали resolve", () => {
    const text = "⟦банк⟧ и ⟦банк⟧";
    expect(
      restoreRemovedTokenNames(text, [{ name: "банк", value: "ВТБ" }], (name, index) =>
        name === "банк" && index === 1 ? "банка ВТБ" : null,
      ),
    ).toBe("ВТБ и банка ВТБ");
  });

  it("пустой список — текст без изменений", () => {
    expect(restoreRemovedTokenNames("⟦имя⟧", [])).toBe("⟦имя⟧");
  });
});
