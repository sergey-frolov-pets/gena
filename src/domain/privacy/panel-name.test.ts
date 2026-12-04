import { describe, expect, it } from "vitest";
import { cleanSuggestName, soleTokenName, valueForUntokenize } from "./panel-name";

describe("soleTokenName", () => {
  it("достаёт имя из единственного токена", () => {
    expect(soleTokenName("⟦имя1⟧")).toBe("имя1");
  });

  it("отклоняет текст вокруг токена", () => {
    expect(soleTokenName("и ⟦имя1⟧")).toBeNull();
    expect(soleTokenName("⟦имя1⟧ ⟦имя2⟧")).toBeNull();
  });
});

describe("cleanSuggestName", () => {
  it("из токена берёт имя", () => {
    expect(cleanSuggestName("⟦вклад⟧", "сумма1")).toBe("вклад");
  });

  it("сырое значение с пробелом → fallback", () => {
    expect(cleanSuggestName("100 рублей", "сумма1")).toBe("сумма1");
  });

  it("короткое слово без цифры в начале оставляет", () => {
    expect(cleanSuggestName("Сергей", "имя1")).toBe("Сергей");
  });
});

describe("valueForUntokenize", () => {
  it("предпочитает форму вхождения", () => {
    expect(
      valueForUntokenize({
        form: "Сергея",
        visible: "⟦имя1⟧",
        entryValue: "Сергей",
        name: "имя1",
      }),
    ).toBe("Сергея");
  });

  it("не возвращает скобки токена из visible", () => {
    expect(
      valueForUntokenize({
        form: null,
        visible: "⟦имя1⟧",
        entryValue: "Сергей",
        name: "имя1",
      }),
    ).toBe("Сергей");
  });

  it("без записи оставляет имя", () => {
    expect(valueForUntokenize({ visible: "⟦гость⟧", name: "гость" })).toBe("гость");
  });
});
