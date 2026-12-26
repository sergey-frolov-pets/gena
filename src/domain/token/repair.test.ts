import { describe, expect, it } from "vitest";
import { repairTokens } from "./repair";

const names = ["имя1", "вклад-1", "счёт_2"];

describe("repairTokens: модель исказила токен", () => {
  it.each([
    ["【имя1】", "⟦имя1⟧"],
    ["〚Имя1〛", "⟦имя1⟧"],
    ["⟦имя 1⟧", "⟦имя1⟧"],
    ["⟦счёт\\_2⟧", "⟦счёт_2⟧"],
    ["Привет, [имя1]!", "Привет, ⟦имя1⟧!"],
    ["⟦вклад 1⟧", "⟦вклад-1⟧"],
  ])("%s", (text, expected) => {
    expect(repairTokens(text, names)).toBe(expected);
  });

  it("ссылки, код, индексы и незнакомые имена остаются", () => {
    for (const text of ["[имя1](https://example.test)", "`[имя1]`", "arr[имя1]", "[имя1]: x", "⟦имя9⟧", "[ ] дело"]) {
      expect(repairTokens(text, names)).toBe(text);
    }
  });

  it("неоднозначное имя не угадываем", () => {
    expect(repairTokens("⟦имя 1⟧", ["имя1", "имя-1"])).toBe("⟦имя 1⟧");
    expect(repairTokens("【имя-1】", ["имя1", "имя-1"])).toBe("⟦имя-1⟧");
  });
});
