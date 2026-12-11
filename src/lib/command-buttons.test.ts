import { describe, expect, it } from "vitest";

import { parseCommandButtons } from "./command-buttons";

describe("parseCommandButtons: команды ищутся по всему тексту, текст не режется", () => {
  it("пустой ввод", () => {
    expect(parseCommandButtons("")).toEqual({ buttons: [], displayText: "" });
  });

  it("команды в середине текста → кнопки, текст полностью сохранён", () => {
    const r = parseCommandButtons("Вот план:\n/lock\n/reload\nготово.");
    expect(r.buttons.map((b) => b.raw)).toEqual(["/lock", "/reload"]);
    expect(r.displayText).toBe("Вот план:\n/lock\n/reload\nготово.");
  });

  it("команды по краям тоже находятся", () => {
    const r = parseCommandButtons("/approve 12345\nДелаем? Скажи да или нет.\nок");
    expect(r.buttons.map((b) => b.raw)).toEqual(["/approve 12345", "ок"]);
    expect(r.displayText).toBe("/approve 12345\nДелаем? Скажи да или нет.\nок");
  });

  it("не более 3 кнопок на сообщение", () => {
    const r = parseCommandButtons("/lock\n/reload\n/vault\nДелать?");
    expect(r.buttons.length).toBe(3);
  });

  it("дубликаты команд не дублируют кнопки", () => {
    const r = parseCommandButtons("/reload сделай\nпотом /reload");
    expect(r.buttons.length).toBe(1);
  });

  it("фраза «Делать?» распознаётся в середине", () => {
    const r = parseCommandButtons("План готов.\nДелать?\nЕсли да — начну.");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
  });

  it("не-командная строка не мешает: соседние команды находятся", () => {
    const r = parseCommandButtons("/lock\nобычный текст\nок");
    expect(r.buttons.map((b) => b.raw)).toEqual(["/lock", "ок"]);
    expect(r.displayText).toBe("/lock\nобычный текст\nок");
  });

  it("фразы «да/ок» внутри длинной строки не триггерят", () => {
    const r = parseCommandButtons("Скажи да или ок, потом продолжим.");
    expect(r.buttons).toEqual([]);
  });

  it("неизвестный slash — не кнопка", () => {
    const r = parseCommandButtons("/totally-unknown\nтекст");
    expect(r.buttons).toEqual([]);
  });

  it("фраза в хвосте абзаца → кнопка, текст не вырезается", () => {
    const r = parseCommandButtons("План такой: раз, два, три. Делать?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
    expect(r.displayText).toBe("План такой: раз, два, три. Делать?");
  });

  it("выключенная настройка — кнопок нет", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: false });
    const r = parseCommandButtons("/reload");
    expect(r.buttons).toEqual([]);
    expect(r.displayText).toBe("/reload");
  });

  it("правила задаются из настроек: своё правило матчится, отключённое дефолтное — нет", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/approve\n",
      phrases: "делать\\s*[!?] = Делать?\n",
    });
    // /project есть в старом хардкоде, но не в настройках → кнопки нет.
    const r1 = parseCommandButtons("/project abc\nПлан готов.");
    expect(r1.buttons).toEqual([]);
    // /approve задан как «сырая строка» → кнопка с raw-текстом как лейбл.
    const r2 = parseCommandButtons("/approve 42\nГотово.");
    expect(r2.buttons).toEqual([{ raw: "/approve 42", label: "/approve 42" }]);
    // Своё фразовое правило работает.
    const r3 = parseCommandButtons("План готов.\nДелать?");
    expect(r3.buttons).toEqual([{ raw: "Делать?", label: "Делать?" }]);
  });
});
