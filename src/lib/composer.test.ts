import { describe, expect, it } from "vitest";
import {
  COMPOSER_MAX_LINES,
  composerFieldHeight,
  composerLinesForContent,
  isComposingKey,
  isNewlineKey,
  isSendKey,
  type KeyLike,
} from "./composer";

/** Минимальное событие клавиатуры для проверки правил. */
function key(overrides: Partial<KeyLike> = {}): KeyLike {
  return { key: "Enter", ...overrides };
}

describe("composer: клавиши отправки", () => {
  it("Shift+Enter отправляет (решение Сергея 20.11.2026)", () => {
    expect(isSendKey(key({ shiftKey: true }))).toBe(true);
  });

  it("Ctrl+Enter и Cmd+Enter отправляют", () => {
    expect(isSendKey(key({ ctrlKey: true }))).toBe(true);
    expect(isSendKey(key({ metaKey: true }))).toBe(true);
  });

  it("простой Enter — не отправка, а новая строка", () => {
    const plain = key();
    expect(isSendKey(plain)).toBe(false);
    expect(isNewlineKey(plain)).toBe(true);
  });

  it("Enter во время IME-ввода не отправляет", () => {
    expect(isComposingKey(key({ isComposing: true }))).toBe(true);
    expect(isSendKey(key({ shiftKey: true, isComposing: true }))).toBe(false);
    expect(isSendKey(key({ ctrlKey: true, keyCode: 229 }))).toBe(false);
    expect(isNewlineKey(key({ isComposing: true }))).toBe(false);
  });

  it("не Enter не считается отправкой, даже со Shift", () => {
    expect(isSendKey(key({ key: "a", shiftKey: true }))).toBe(false);
    expect(isSendKey(key({ key: "Escape" }))).toBe(false);
    expect(isNewlineKey(key({ key: "Escape" }))).toBe(false);
  });
});

describe("composer: высота поля ввода", () => {
  const line = 20;
  const pad = 12;

  it("одна строка — минимальная высота как есть", () => {
    expect(composerFieldHeight(1, line, pad)).toBe(line + pad);
  });

  it("удалил перенос — поле сжалось обратно до одной строки (26.11.2026)", () => {
    expect(composerFieldHeight(2, line, pad)).toBe(2 * line + pad);
    expect(composerFieldHeight(3, line, pad)).toBe(3 * line + pad);
    // Обратный проход — то, что раньше не работало: 2 строки → 1.
    expect(composerFieldHeight(1, line, pad)).toBe(line + pad);
  });

  it("рост ограничен четырьмя строками — дальше скролл", () => {
    expect(composerFieldHeight(9, line, pad)).toBe(COMPOSER_MAX_LINES * line + pad);
  });

  it("мусорный замер не ломает высоту", () => {
    expect(composerFieldHeight(0, line, pad)).toBe(line + pad);
    expect(composerFieldHeight(Number.NaN, line, pad)).toBe(line + pad);
    expect(composerFieldHeight(1.4, line, pad)).toBe(line + pad);
  });

  it("без line-height и padding не падает в ноль", () => {
    expect(composerFieldHeight(2, 0, 0)).toBe(2 * 20);
  });
});

describe("composer: строки по измеренной высоте текста", () => {
  const line = 20;

  it("короткий текст — одна строка, даже если оценка больше", () => {
    expect(composerLinesForContent(line, 3, line)).toBe(1);
    expect(composerLinesForContent(line + 1, 2, line)).toBe(1);
  });

  it("перенос на вторую строку — ровно две", () => {
    expect(composerLinesForContent(line + 2, 3, line)).toBe(2);
    expect(composerLinesForContent(2 * line, 4, line)).toBe(2);
  });

  it("третья и четвёртая строки", () => {
    expect(composerLinesForContent(2 * line + 2, 4, line)).toBe(3);
    expect(composerLinesForContent(3 * line + 2, 5, line)).toBe(4);
  });

  it("длинный текст упирается в четыре строки", () => {
    expect(composerLinesForContent(10 * line, 10, line)).toBe(COMPOSER_MAX_LINES);
    expect(composerLinesForContent(6 * line, 9, line)).toBe(COMPOSER_MAX_LINES);
  });

  it("инвариант: высота не меньше текста (регрессия обрезанного верха)", () => {
    for (let content = 1; content <= 4 * line; content += 7) {
      const guess = Math.ceil(content / line) + 1;
      const lines = composerLinesForContent(content, guess, line);
      expect(lines * line).toBeGreaterThanOrEqual(content - 1);
    }
  });

  it("мусор на входе не ломает подсчёт", () => {
    expect(composerLinesForContent(Number.NaN, Number.NaN, line)).toBe(1);
    expect(composerLinesForContent(-50, 0, line)).toBe(1);
    expect(composerLinesForContent(0, 0, 0)).toBe(1);
  });
});

describe("composer: характеризация перед рефакторингом", () => {
  it("Alt+Enter не отправляет и остаётся переносом строки", () => {
    expect(isSendKey(key({ altKey: true }))).toBe(false);
    expect(isNewlineKey(key({ altKey: true }))).toBe(true);
  });

  it("keyCode 229 (IME) блокирует и отправку, и перенос", () => {
    const e = key({ shiftKey: true, keyCode: 229 });
    expect(isSendKey(e)).toBe(false);
    expect(isNewlineKey(e)).toBe(false);
  });

  it("мусорный lineHeight и NaN не ломают высоту", () => {
    expect(composerFieldHeight(2, 0, 0)).toBe(2 * 20);
    expect(composerFieldHeight(Number.NaN, 20, 0)).toBe(20);
  });

  it("высота не убывает с ростом числа строк", () => {
    let prev = -1;
    for (let lines = 1; lines <= 6; lines += 0.5) {
      const h = composerFieldHeight(lines, 20, 12);
      expect(h).toBeGreaterThanOrEqual(prev);
      prev = h;
    }
  });

  it("число строк не убывает с ростом высоты текста", () => {
    let prev = 0;
    for (let content = 0; content <= 120; content += 3) {
      const lines = composerLinesForContent(content, COMPOSER_MAX_LINES, 20);
      expect(lines).toBeGreaterThanOrEqual(prev);
      prev = lines;
    }
  });

  it("высота упирается в потолок из четырёх строк", () => {
    expect(composerFieldHeight(4, 20, 12)).toBe(4 * 20 + 12);
    expect(composerFieldHeight(9, 20, 12)).toBe(4 * 20 + 12);
  });
});
