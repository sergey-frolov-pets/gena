import { describe, expect, it } from "vitest";
import { clampShiftX } from "./popover-clamp";

describe("clampShiftX", () => {
  it("не трогает меню, которое уже внутри", () => {
    expect(clampShiftX({ left: 100, right: 340 }, 500)).toBe(0);
  });

  it("сдвигает влево, если правый край за экраном", () => {
    // Телефон 360, меню висит right:0 от кнопки у самого края.
    expect(clampShiftX({ left: 123, right: 363 }, 360)).toBe(-11);
  });

  it("сдвигает вправо, если левый край за экраном", () => {
    // Ландшафт: кнопка в середине, меню 240px растёт влево и уходит за край.
    expect(clampShiftX({ left: -40, right: 200 }, 500)).toBe(48);
  });

  it("учитывает свой отступ", () => {
    expect(clampShiftX({ left: 2, right: 242 }, 320, 12)).toBe(10);
  });

  it("не двигает меню шире экрана дальше левого края", () => {
    // 240px меню на 200px экране: сначала правый край, потом левый — левый край важнее.
    expect(clampShiftX({ left: 0, right: 240 }, 200)).toBe(8);
  });

  it("на невалидных числах ничего не ломает", () => {
    expect(clampShiftX({ left: Number.NaN, right: Number.NaN }, 360)).toBe(0);
  });
});
