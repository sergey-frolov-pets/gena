import { describe, expect, it } from "vitest";
import { PROJECT_NAME_MAX, projectInitials, shortProjectName } from "./project-label";

describe("подписи проекта", () => {
  it("короткое имя остаётся как есть", () => {
    expect(shortProjectName("Дом")).toBe("Дом");
    expect(shortProjectName("  Дом  ")).toBe("Дом");
  });

  it("длинное имя обрезается по границе слова", () => {
    expect(shortProjectName("Покупки и доставка")).toBe("Покупки");
  });

  it("одно длинное слово режется с многоточием", () => {
    const label = shortProjectName("Супердлинноеназваниепроекта");
    expect(label.length).toBeLessThanOrEqual(PROJECT_NAME_MAX);
    expect(label.endsWith("…")).toBe(true);
  });

  it("пустое имя даёт пустую подпись", () => {
    expect(shortProjectName("   ")).toBe("");
    expect(projectInitials("")).toBe("");
  });

  it("инициалы: первое слово — две первые буквы", () => {
    expect(projectInitials("Дом")).toBe("До");
  });

  it("инициалы: несколько слов — первые буквы слов", () => {
    expect(projectInitials("дизайн системы")).toBe("Дс");
    expect(projectInitials("А Б В", 3)).toBe("Абв");
  });

  it("инициалы: одна буква для кружка на вкладке", () => {
    expect(projectInitials("Дом", 1)).toBe("Д");
    expect(projectInitials("дизайн системы", 1)).toBe("Д");
  });
});
