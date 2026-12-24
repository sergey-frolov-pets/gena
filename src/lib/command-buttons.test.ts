import { beforeEach, describe, expect, it } from "vitest";

import { linkifyCommands, parseCommandButtons, useCommandButtons } from "./command-buttons";

describe("parseCommandButtons", () => {
  beforeEach(() => {
    const { settings } = useCommandButtons();
    settings.value.enabled = true;
    settings.value.customPhrases = "";
  });

  it("возвращает текст как есть при пустом вводе", () => {
    expect(parseCommandButtons("")).toEqual({ buttons: [], displayText: "" });
  });

  it("slash-команда первой строкой → кнопка, текст без неё", () => {
    const r = parseCommandButtons("/approve 12345\nДелаем? Скажи да или нет.");
    expect(r.buttons).toEqual([
      { raw: "/approve 12345", label: "Подтвердить #12345", send: "/approve 12345" },
    ]);
    expect(r.displayText).toBe("Делаем? Скажи да или нет.");
  });

  it("подтверждающая фраза последней строкой → кнопка «Ответить „Да“»", () => {
    const r = parseCommandButtons("Коммитим изменения в main.\nок");
    expect(r.buttons).toEqual([{ raw: "ок", label: "Ответить «Да»", send: "ок" }]);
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

  it("команда в середине текста превращается в кнопку", () => {
    const r = parseCommandButtons("Вот план:\n/lock\nостальное — потом");
    expect(r.buttons.length).toBe(1);
    expect(r.buttons[0].raw).toBe("/lock");
    expect(r.displayText).not.toContain("/lock");
  });

  it("не более 6 кнопок на сообщение", () => {
    const r = parseCommandButtons(
      "/approve 1\n/approve 2\n/approve 3\n/approve 4\n/approve 5\n/approve 6\n/approve 7",
    );
    expect(r.buttons.length).toBe(6);
  });

  it("не-командная строка между командами остаётся в тексте", () => {
    const r = parseCommandButtons("/lock\nобычный текст\nок");
    expect(r.buttons.map((b) => b.label)).toEqual(["Заблокировать сейф", "Ответить «Да»"]);
    expect(r.displayText).toBe("обычный текст");
  });

  it("фразы «да/ок» внутри длинной строки не триггерят", () => {
    const r = parseCommandButtons("Скажи да или ок, потом продолжим.");
    expect(r.buttons).toEqual([]);
  });

  it("пустой текст между командой и телом съедается", () => {
    const r = parseCommandButtons("/reload\n\nСодержимое ответа.");
    expect(r.buttons.map((b) => b.label)).toEqual(["Перезагрузить"]);
    expect(r.displayText).toBe("Содержимое ответа.");
  });

  it("slash-команда в середине строки → кнопка, текст не меняется", () => {
    const text = "Назови id: /approve 12345, и я подтвержу.";
    const r = parseCommandButtons(text);
    expect(r.buttons).toEqual([
      { raw: "/approve 12345", label: "Подтвердить #12345", send: "/approve 12345" },
    ]);
    expect(r.displayText).toBe(text);
  });

  it("команда в inline-code не превращается в кнопку", () => {
    const r = parseCommandButtons("Выполни `/approve 12345` в терминале.");
    expect(r.buttons).toEqual([]);
  });

  it("команда в код-блоке не превращается в кнопку", () => {
    const r = parseCommandButtons("Пример:\n```\n/approve 12345\n```\nГотово.");
    expect(r.buttons).toEqual([]);
    expect(r.displayText).toContain("/approve");
  });

  it("«foo/approve» в середине строки — не команда", () => {
    const r = parseCommandButtons("Ссылка: https://x.y/foo/approve идёт мимо.");
    expect(r.buttons).toEqual([]);
  });
});

describe("пользовательские фразы и настройки", () => {
  it("кастомная фраза «текст = подпись» распознаётся", () => {
    const { settings } = useCommandButtons();
    settings.value.enabled = true;
    settings.value.customPhrases = "поехали = Поехали";
    const r = parseCommandButtons("Всё готово.\nпоехали");
    expect(r.buttons.map((b) => b.label)).toEqual(["Поехали"]);
    expect(r.displayText).toBe("Всё готово.");
  });

  it("кастомная фраза приоритетнее дефолтной", () => {
    const { settings } = useCommandButtons();
    settings.value.customPhrases = "ок = Запускаем";
    const r = parseCommandButtons("ок");
    expect(r.buttons.map((b) => b.label)).toEqual(["Запускаем"]);
  });

  it("невалидный regex в кастомной фразе не роняет разбор", () => {
    const { settings } = useCommandButtons();
    settings.value.customPhrases = "( = Скобка";
    const r = parseCommandButtons("текст");
    expect(r.buttons).toEqual([]);
    expect(r.displayText).toBe("текст");
  });

  it("строка без = игнорируется", () => {
    const { settings } = useCommandButtons();
    settings.value.customPhrases = "просто текст";
    expect(parseCommandButtons("просто текст").buttons).toEqual([]);
  });

  it("выключенные кнопки отключают и кастомные фразы", () => {
    const { settings } = useCommandButtons();
    settings.value.enabled = false;
    settings.value.customPhrases = "поехали = Поехали";
    const r = parseCommandButtons("поехали");
    expect(r.buttons).toEqual([]);
    expect(r.displayText).toBe("поехали");
  });
});


describe("linkifyCommands — команды инлайн-ссылками в тексте", () => {
  beforeEach(() => {
    const { settings } = useCommandButtons();
    settings.value.enabled = true;
    settings.value.customPhrases = "";
  });

  it("slash-команда в тексте → ссылка, остальной текст сохранён", () => {
    const text = "Скажи /approve 12345 и продолжим.";
    expect(linkifyCommands(text)).toBe(
      "Скажи [Подтвердить #12345](<gena-cmd:%2Fapprove%2012345>) и продолжим.",
    );
  });

  it("короткая строка-фраза «ок» становится ссылкой, строка сохраняется", () => {
    const text = "Коммитим изменения в main.\nок";
    expect(linkifyCommands(text)).toBe(
      'Коммитим изменения в main.\n[Ответить «Да»](<gena-cmd:%D0%BE%D0%BA>)',
    );
  });

  it("не более 8 команд превращаются в ссылки", () => {
    const lines = Array.from({ length: 10 }, () => "ок");
    const out = linkifyCommands(lines.join("\n"));
    expect(out.match(/gena-cmd:/g)?.length ?? 0).toBe(8);
  });

  it("команда в код-блоке не размечается", () => {
    const text = "```\n/approve 1\n```";
    expect(linkifyCommands(text)).toBe(text);
  });

  it("команда в inline-code не размечается", () => {
    const text = "набери `/approve 1` в чате";
    expect(linkifyCommands(text)).toBe(text);
  });

  it("выключено настройками — текст без изменений", () => {
    const { settings } = useCommandButtons();
    settings.value.enabled = false;
    expect(linkifyCommands("скажи /approve 1")).toBe("скажи /approve 1");
  });

  it("несколько команд в одной строке", () => {
    const out = linkifyCommands("Наберите /approve 1 или /deny 1.");
    expect(out.match(/gena-cmd:/g)?.length ?? 0).toBe(2);
  });
});

describe('любые /команды инлайн', () => {
  it('неизвестная команда в середине строки — ссылка', () => {
    const out = linkifyCommands('см. /weather moscow завтра');
    expect(out).toContain('[/weather moscow](<gena-cmd:');
  });
  it('концевая пунктуация не съедается', () => {
    const out = linkifyCommands('нажми /deny 7.');
    // /deny — словарная: приоритет у неё, лейбл из словаря.
    expect(out).toContain('[Отклонить 7](<gena-cmd:');
    expect(out.endsWith('.')).toBe(true);
  });
  it('внутри foo/bar не размечается', () => {
    expect(linkifyCommands('путь foo/bar baz')).toBe('путь foo/bar baz');
  });
  it('инлайн-код защищён', () => {
    expect(linkifyCommands('код \`/approve 1\` конец')).toBe('код \`/approve 1\` конец');
  });
});
describe('пути не размечаются', () => {
  it('путь с продолжением слэшем не размечается', () => {
    expect(linkifyCommands('ссылка (/pico/media/x.png) тут')).toBe('ссылка (/pico/media/x.png) тут');
    expect(linkifyCommands('файл /root/.picoclaw/workspace/agent.md')).toBe(
      'файл /root/.picoclaw/workspace/agent.md',
    );
  });
  it('команда без продолжения-пути остаётся ссылкой', () => {
    const out = linkifyCommands('файл /root. txt');
    expect(out).toContain('gena-cmd:');
  });
});