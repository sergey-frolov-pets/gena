import { describe, expect, it } from "vitest";
import { isAnswerlessTurn } from "./message";

describe("isAnswerlessTurn", () => {
  it("пустой ответ без текстовых кадров — незавершённый ход", () => {
    expect(isAnswerlessTurn("", false)).toBe(true);
    expect(isAnswerlessTurn("   \n", false)).toBe(true);
  });

  it("текст в кадрах — ход состоялся, даже если reply пуст", () => {
    expect(isAnswerlessTurn("", true)).toBe(false);
  });

  it("вложение без подписи — тоже ответ", () => {
    expect(isAnswerlessTurn("", false, 1)).toBe(false);
  });

  it("непустой ответ — обычный ход", () => {
    expect(isAnswerlessTurn("ответ", false)).toBe(false);
  });
});
