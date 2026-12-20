import { beforeEach, describe, expect, it } from "vitest";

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
    const r = parseCommandButtons("/approve 1234abcd\nДелаем? Скажи да или нет.\nок");
    expect(r.buttons.map((b) => b.raw)).toEqual(["/approve 1234abcd", "ок"]);
    expect(r.displayText).toBe("/approve 1234abcd\nДелаем? Скажи да или нет.\nок");
  });

  it("не более 6 кнопок на сообщение", () => {
    const r = parseCommandButtons("/approve 1234abcd\n/deny x\n/vault\n/lock\n/reload\n/unlock\n/project abc\n/recover x");
    expect(r.buttons.length).toBe(6);
  });

  it("дубликаты команд не дублируют кнопки", () => {
    const r = parseCommandButtons("/reload сделай\nпотом /reload");
    expect(r.buttons.length).toBe(1);
  });

  it("одна команда с разными аргументами — разные кнопки", () => {
    const r = parseCommandButtons(
      "/approve 423873d1\n/approve a1b2c3d4\n/approve deadbeef",
    );
    expect(r.buttons.map((b) => b.raw)).toEqual([
      "/approve 423873d1",
      "/approve a1b2c3d4",
      "/approve deadbeef",
    ]);
  });

  it("одинаковые аргументы дедупятся в одну кнопку", () => {
    const r = parseCommandButtons("/approve 423873d1\n/approve 423873d1");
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

  it("id в бэктиках/с пунктуацией — мусор срезается, raw чистый", () => {
    const r = parseCommandButtons("/approve `423873d1`,\nтекст");
    expect(r.buttons).toEqual([{ raw: "/approve 423873d1", label: "Подтвердить 423873d1", send: "/approve 423873d1" }]);
    expect(r.displayText).toBe("/approve `423873d1`,\nтекст");
  });

  it("аргумент не по шаблону настройки — кнопка без аргумента", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/approve <арг:^[a-f0-9]{8}$> = Подтвердить %s\n",
      phrases: "",
    });
    // «хотя» — обычное слово, к команде не приклеивается.
    const r1 = parseCommandButtons("/approve хотя не надо");
    expect(r1.buttons).toEqual([{ raw: "/approve", label: "Подтвердить", send: "/approve" }]);
    // невалидный id тоже отсекается.
    const r2 = parseCommandButtons("/approve 12345");
    expect(r2.buttons).toEqual([{ raw: "/approve", label: "Подтвердить", send: "/approve" }]);
    // валидный id проходит.
    const r3 = parseCommandButtons("/approve `423873d1`,\nтекст");
    expect(r3.buttons).toEqual([{ raw: "/approve 423873d1", label: "Подтвердить 423873d1", send: "/approve 423873d1" }]);
    resetCommandButtonsForTests(); // не оставлять сид следующим тестам
  });

  it("миграция: старый дефолт слэш-команд (3 кнопки) заменяется на новый", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/approve <арг:^[a-f0-9]{8}$> = Подтвердить #%s\n/deny = Отклонить\n/reload = Перезагрузить",
      phrases: "",
    });
    // Перезагрузить модуль и прогнать loadSettings поверх «старых» localStorage-настроек.
    resetCommandButtonsForTests();
    const { useCommandButtons } = await import("./command-buttons");
    const { settings } = useCommandButtons();
    expect(settings.value.slashCommands.split("\n").length).toBeGreaterThanOrEqual(6);
    expect(settings.value.slashCommands).not.toContain("#%s");
    resetCommandButtonsForTests();
  });

  it("миграция не трогает пользовательский словарь", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/ping = Пинг",
      phrases: "",
    });
    resetCommandButtonsForTests();
    const { useCommandButtons } = await import("./command-buttons");
    const { settings } = useCommandButtons();
    expect(settings.value.slashCommands).toBe("/ping = Пинг");
    resetCommandButtonsForTests();
  });

  it("без шаблона аргумента поведение прежнее (обратная совместимость)", async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true, slashCommands: "/project <арг> = Проект: %s\n", phrases: "" });
    const r = parseCommandButtons("/project abc\nПлан готов.");
    expect(r.buttons).toEqual([{ raw: "/project abc", label: "Проект: abc", send: "/project abc" }]);
    resetCommandButtonsForTests(); // не оставлять сид следующим тестам
  });

  it("фраза в хвосте абзаца → кнопка, текст не вырезается", () => {
    const r = parseCommandButtons("План такой: раз, два, три. Делать?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
    expect(r.displayText).toBe("План такой: раз, два, три. Делать?");
  });

  it("displayText не подменяется лейблом", () => {
    const r = parseCommandButtons("/approve 1234abcd\nДелаем? Скажи да или нет.\nок");
    expect(r.displayText).toBe("/approve 1234abcd\nДелаем? Скажи да или нет.\nок");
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
    expect(r2.buttons).toEqual([{ raw: "/approve 42", label: "/approve 42", send: "/approve 42" }]);
    // Своё фразовое правило работает.
    const r3 = parseCommandButtons("План готов.\nДелать?");
    expect(r3.buttons).toEqual([{ raw: "Делать?", label: "Делать?", send: "Делать?" }]);
  });
});

describe("тройки: raw/label/send и markdown-триггеры", () => {
  beforeEach(async () => {
    const { resetCommandButtonsForTests, seedSettings } = await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/approve <арг> = Подтвердить %s = /approve %s\n",
      phrases: "согласен[?!.]* = Да = Да\nделать\\s*[!?] = Делать?\n",
    });
  });

  it("третье поле — что отправить при клике", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("План готов. Согласен?");
    expect(r.buttons[0]).toEqual({ raw: "Согласен?", label: "Да", send: "Да" });
  });

  it("без третьего поля send = label", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("Ну что.\nДелать?");
    expect(r.buttons[0]).toEqual({ raw: "Делать?", label: "Делать?", send: "Делать?" });
  });

  it("slash с лейблом без третьего поля: send = исходная строка, не лейбл", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({
      enabled: true,
      slashCommands: "/approve <арг> = Подтвердить %s\n",
      phrases: "",
    });
    const r = parseCommandButtons("/approve 1234abcd");
    expect(r.buttons[0]).toEqual({
      raw: "/approve 1234abcd",
      label: "Подтвердить 1234abcd",
      send: "/approve 1234abcd",
    });
  });

  it("markdown-жирный триггер в отдельной строке матчится", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("Итого:\n**Согласен?**");
    expect(r.buttons[0]?.label).toBe("Да");
  });

  it("слэш с аргументом: send подставляет %s", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("/approve 1234abcd");
    expect(r.buttons[0]).toEqual({ raw: "/approve 1234abcd", label: "Подтвердить 1234abcd", send: "/approve 1234abcd" });
  });
});

describe("команды в списках", () => {
  it("маркированный список: «- /approve 562f39b2 (10 мин)» → кнопка с чистой командой", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true });
    const r = parseCommandButtons("- /approve 562f39b2 (10 мин)");
    expect(r.buttons[0]?.raw).toBe("/approve 562f39b2");
    expect(r.buttons[0]?.label).toContain("562f39b2");
  });

  it("нумерованный список: команда на отдельной строке пункта", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true });
    const r = parseCommandButtons("1. Шаг один\n2. /approve 562f39b2");
    expect(r.buttons.map((b) => b.raw)).toContain("/approve 562f39b2");
  });
});

describe("команды в любом месте строки", () => {
  it("slash в середине строки матчится, raw — только команда с аргументом", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("Если готов — /approve 562f (10 мин), жму.");
    expect(r.buttons[0]?.raw).toBe("/approve 562f");
    expect(r.buttons[0]?.send).toBe("/approve 562f");
  });

  it("фраза в середине строки: сегмент после точки матчится", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("План собран и проверен. Делать?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Делать?"]);
  });

  it("«да» внутри слова «когда» не триггерит", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("Скажи, когда будет готово.");
    expect(r.buttons).toEqual([]);
  });

  it("фраза-подтверждение в конце абзаца матчится", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true });
    const r = parseCommandButtons("Всё собрано, тесты зелёные. Согласен?");
    expect(r.buttons.map((b) => b.label)).toEqual(["Да"]);
  });
});

describe("sanitize: мусор из копипаста не попадает в label/send", () => {
  it("NBSP в аргументе команды вычищается", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("/approve\u00A0562f39b2");
    expect(r.buttons[0]?.send).toBe("/approve 562f39b2");
    expect(r.buttons[0]?.raw).not.toMatch(/\u00A0/);
  });

  it("markdown-обёртки в лейбле из настроек срезаются", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true, phrases: "да[.!]? = **Точно да**" });
    const r = parseCommandButtons("Да.");
    expect(r.buttons[0]?.label).toBe("Точно да");
    expect(r.buttons[0]?.send).toBe("Точно да");
  });

  it("zero-width символ в slash-аргументе удаляется", async () => {
    const { parseCommandButtons } = await import("./command-buttons");
    const r = parseCommandButtons("/approve 562f\u200B39b2");
    expect(r.buttons[0]?.send).toBe("/approve 562f 39b2");
  });

  it("типографские кавычки в лейбле нормализуются", async () => {
    const { parseCommandButtons, resetCommandButtonsForTests, seedSettings } =
      await import("./command-buttons");
    resetCommandButtonsForTests();
    seedSettings({ enabled: true, phrases: "статус[.!]? = Статус «сейфа»" });
    const r = parseCommandButtons("Статус.");
    expect(r.buttons[0]?.label).toBe('Статус "сейфа"');
  });
});
