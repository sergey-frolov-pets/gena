// @vitest-environment jsdom
import { nextTick } from "vue";
import { beforeEach, describe, expect, it } from "vitest";
import { CHAT_WIDTH_MAX, CHAT_WIDTH_MIN, DEFAULT_CHAT_WIDTH, readInitialChatWidth, useAppearance } from "./appearance";

describe("ширина диалога", () => {
  beforeEach(() => localStorage.clear());

  it("без сохранённого значения берёт ширину по умолчанию", () => {
    expect(readInitialChatWidth()).toBe(DEFAULT_CHAT_WIDTH);
    localStorage.setItem("gena-chat-width", "мусор");
    expect(readInitialChatWidth()).toBe(DEFAULT_CHAT_WIDTH);
  });

  it("держит сохранённое значение в границах", () => {
    localStorage.setItem("gena-chat-width", "1200");
    expect(readInitialChatWidth()).toBe(1200);
    localStorage.setItem("gena-chat-width", "10");
    expect(readInitialChatWidth()).toBe(CHAT_WIDTH_MIN);
    localStorage.setItem("gena-chat-width", "9000");
    expect(readInitialChatWidth()).toBe(CHAT_WIDTH_MAX);
  });

  it("выбор сразу попадает в CSS и в хранилище", async () => {
    useAppearance().setChatWidth(1200);
    await nextTick();
    expect(document.documentElement.style.getPropertyValue("--chat-width")).toBe("1200px");
    expect(localStorage.getItem("gena-chat-width")).toBe("1200");
  });
});
