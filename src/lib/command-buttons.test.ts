import { describe, expect, it } from "vitest";

import { parseCommandButtons } from "./command-buttons";

describe("parseCommandButtons", () => {
  it("возвращает текст как есть при пустом вводе", () => {
    expect(parseCommandButtons("")).toEqual({ buttons: [], displayText: "" });
  });

  it("slash-команда первой строкой → кнопка, текст без неё", () => {
    const r = parseCommandButtons("/approve 12345\nДелаем? Скажи да или нет.");
    expect(r.buttons).toEqual([{ raw: "/approve 12345", label: "Подтвердить #12345" }]);
    expect(r.displayText).toBe("Делаем? Скажи да или нет.");
  });

  it("подтверждающая фраза последней строкой → кнопка «Ответить „Да“»", () => {
    const r = parseCommandButtons("Коммитим изменения в main.\nок");
    expect(r.buttons).toEqual([{ raw: "ок", label: "Ответить «Да»" }]);
    expect(r.displayText).toBe("Коммитим изменения в main.");
  });

  it("фраза «Делать?» распознаётся", () => {
    const r = parseCommandButtons("План готов.\nДелать?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
  });

  it("регистр и знаки в конце не важны", () => {
    const r = parseCommandButtons("готово\nМЕРЖ!");
    expect(r.buttons.map((b) => b.label)).toEqual(["Мерж"]);
  });

  it("команда в середине текста не превращается в кнопку", () => {
    const r = parseCommandButtons("Вот план:\n/lock\nостальное — потом");
    expect(r.buttons).toEqual([]);
    expect(r.displayText).toContain("/lock");
  });

  it("не более 3 кнопок на сообщение", () => {
    const r = parseCommandButtons("/lock\n/ vault\n/reload\nДелать?");
    expect(r.buttons.length).toBe(3);
  });

  it("не-командная строка между командами останавливает разбор с этого края", () => {
    const r = parseCommandButtons("/lock\nобычный текст\nок");
    // верхняя — кнопка, нижняя — тоже (края разбираются независимо),
    // «обычный текст» остаётся в тексте.
    expect(r.buttons.map((b) => b.label)).toEqual(["Заблокировать сейф", "Ответить «Да»"]);
    expect(r.displayText).toBe("обычный текст");
  });

  it("фразы «да/ок» внутри длинной строки не триггерят", () => {
    const r = parseCommandButtons("Скажи да или ок, потом продолжим.");
    expect(r.buttons).toEqual([]);
  });

  it("неизвестный slash — не кнопка", () => {
    const r = parseCommandButtons("/totally-unknown\nтекст");
    expect(r.buttons).toEqual([]);
  });

  it("пустой текст между командой и телом съедается", () => {
    const r = parseCommandButtons("/reload\n\nСодержимое ответа.");
    expect(r.buttons.map((b) => b.label)).toEqual(["Перезагрузить"]);
    expect(r.displayText).toBe("Содержимое ответа.");
  });
});

describe("parseCommandButtons: фраза в хвосте абзаца", () => {
  it("последнее короткое предложение абзаца «Делать?» → кнопка, из текста вырезано", () => {
    const r = parseCommandButtons("План такой: раз, два, три. Делать?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
    expect(r.displayText).toBe("План такой: раз, два, три.");
  });

  it("да/ок в хвосте абзаца → кнопка «Ответить „Да“»", () => {
    const r = parseCommandButtons("Готово, жду подтверждения. ок?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Ответить «Да»"]);
    expect(r.displayText).toBe("Готово, жду подтверждения.");
  });

  it("длинное последнее предложение не триггерит", () => {
    const r = parseCommandButtons("Скажи да или нет, и я продолжу работу по плану.");
    expect(r.buttons).toEqual([]);
  });

  it("правила задаются из настроек: своё правило матчится, отключённое дефолтное — нет", async () => {
    const { resetCommandButtonsForTests } = await import("./command-buttons");
    const { seedSettings } = await import("./command-buttons");
    seedSettings({
      enabled: true,
      slashCommands: "/approve\n",
      phrases: "делать\\s*[!?] = Делать?\n",
    });
    resetCommandButtonsForTests();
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
