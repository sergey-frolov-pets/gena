import { describe, expect, it } from "vitest";
import { canAutoSend, type VoiceSendState } from "./voice-send";

/** Обычная диктовка: идёт, включена человеком, в поле есть текст. */
const ready: VoiceSendState = {
  protectedMode: false,
  listening: true,
  armed: true,
  hasText: true,
};

describe("canAutoSend", () => {
  it("в обычном диалоге отправляет после паузы", () => {
    expect(canAutoSend(ready)).toBe(true);
  });

  it("в защищённом режиме не отправляет никогда — только кнопкой", () => {
    expect(canAutoSend({ ...ready, protectedMode: true })).toBe(false);
  });

  it("без идущей диктовки или без текста паузы не хватает", () => {
    expect(canAutoSend({ ...ready, listening: false })).toBe(false);
    expect(canAutoSend({ ...ready, hasText: false })).toBe(false);
  });

  it("тап по полю снимает автоотправку", () => {
    expect(canAutoSend({ ...ready, armed: false })).toBe(false);
  });
});
