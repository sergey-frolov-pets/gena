import { beforeEach, describe, expect, it } from "vitest";

import { useCommandButtons } from "./command-buttons";
import { linkifyCommandsHtml } from "./command-links";
import { renderMarkdown } from "./markdown/markdown";
import { markChatHtml } from "./tokens/highlight";

const render = (text: string, live = false) => linkifyCommandsHtml(renderMarkdown(text), { live });

/** Команды сообщения: «что отправится» → «что видно». */
function commands(text: string, live = false): [string, string][] {
  return [...render(text, live).matchAll(/<a class="md-cmd[^>]*data-cmd="([^"]*)">(.*?)<\/a>/g)].map((m) => [m[1], m[2]]);
}
const sent = (text: string, live = false) => commands(text, live).map(([send]) => send);

beforeEach(() => {
  const { settings } = useCommandButtons();
  settings.value.enabled = true;
  settings.value.customPhrases = "";
});

describe("одна команда — один вид, как бы её ни оформил агент", () => {
  const expected = [["/approve 12345", "/approve 12345"]];
  it.each([
    "Скажи /approve 12345 и продолжим.",
    "Скажи `/approve 12345` и продолжим.",
    "Скажи **/approve 12345** и продолжим.",
    "Скажи **`/approve 12345`** и продолжим.",
    "Скажи (/approve 12345).",
    "- /approve 12345",
    "| команда |\n|---|\n| `/approve 12345` |",
    "/approve 12345",
  ])("%s", (text) => {
    expect(commands(text)).toEqual(expected);
  });

  it("текст вокруг команды сохраняется", () => {
    expect(render("нажми /deny 7.")).toMatch(/^<p>нажми <a [^>]*>\/deny 7<\/a>\.<\/p>\s*$/);
  });

  it("подпись из настроек — подсказка у команды", () => {
    expect(render("Скажи /approve 12345")).toContain('title="Подтвердить #12345"');
    expect(render("Скажи /weather")).not.toContain("title=");
  });

  it("длинный список команд размечается целиком", () => {
    const names = ["help", "stop", "list", "use", "show", "clear", "check", "start", "context", "switch"];
    expect(sent(names.map((n) => `- /${n} — описание`).join("\n"))).toEqual(names.map((n) => `/${n}`));
  });

  it("выключено в настройках — HTML без изменений", () => {
    useCommandButtons().settings.value.enabled = false;
    expect(sent("скажи /approve 1")).toEqual([]);
  });
});

describe("аргументы", () => {
  it("соседнее слово фразы не попадает в команду", () => {
    expect(sent("набери /help чтобы увидеть список")).toEqual(["/help"]);
    expect(sent("Use /help to see the list")).toEqual(["/help"]);
    expect(sent("/lock закроет сейф")).toEqual(["/lock"]);
  });
  it("похожее на аргумент — попадает", () => {
    expect(sent("см. /weather moscow завтра")).toEqual(["/weather moscow"]);
    expect(sent("открой /project Дом")).toEqual(["/project Дом"]);
  });
  it("в обратных кавычках берётся вся команда", () => {
    expect(sent("`/switch model to gpt-5`")).toEqual(["/switch model to gpt-5"]);
  });
  it("без аргумента %s не показывается и не отправляется", () => {
    expect(commands("Пришли /approve")).toEqual([["/approve", "/approve"]]);
  });
  it("образец вызова — не команда", () => {
    expect(sent("Формат: `/approve <id>`")).toEqual([]);
  });
});

describe("не команды", () => {
  it.each([
    "и/или да/нет foo/bar",
    "файл /root/.picoclaw/workspace/agent.md",
    "каталоги /etc и `/tmp`",
    "ссылка (/pico/media/x.png) тут",
    "файл /notes.md",
    "https://x.y/foo/approve",
    "[текст /lock](https://example.com)",
    "```\n/approve 1\n```",
    "~~~\n/approve 1\n~~~",
    "запусти `cat /approve`",
  ])("%s", (text) => {
    expect(sent(text)).toEqual([]);
  });
  it("более длинное имя не путается со словарным", () => {
    expect(sent("/lockscreen тут")).toEqual(["/lockscreen"]);
  });
});

describe("защищённый чат: подсветка масок", () => {
  const mark = (text: string, value: string) => {
    const start = text.indexOf(value);
    return markChatHtml(text, false, (raw) => raw, [{ start, end: start + value.length, kind: "candidate" } as never]);
  };
  it("разметка маски не ломается", () => {
    const html = render(mark("Привет, Иван, дальше", "Иван"));
    expect(html).toBe(renderMarkdown(mark("Привет, Иван, дальше", "Иван")));
    expect(html).not.toContain("md-cmd");
  });
  it("подсвеченный аргумент остаётся частью команды", () => {
    expect(sent(mark("Скажи /approve 12345 сейчас", "12345"))).toEqual(["/approve 12345"]);
    expect(sent(mark("Скажи `/approve 12345` сейчас", "12345"))).toEqual(["/approve 12345"]);
  });
  it("маска шире команды: теги остаются парными", () => {
    const html = render(mark("Скажи /approve 12345 сейчас", "12345 сейчас"));
    expect(html).toMatch(/>\/approve 12345<\/a><span [^>]*> сейчас<\/span>/);
  });
});

describe("живой ответ", () => {
  it("недописанная команда в конце ещё не ссылка", () => {
    expect(sent("Пришли /approve 12", true)).toEqual([]);
    expect(sent("Пришли `/approve 12`", true)).toEqual([]);
  });
  it("дописанная — ссылка сразу, не дожидаясь конца ответа", () => {
    expect(sent("Пришли /approve 12345, и я", true)).toEqual(["/approve 12345"]);
  });
});

describe("фразы-подтверждения", () => {
  it("отдельная строка становится ссылкой, фраза в тексте — нет", () => {
    expect(commands("Коммитим в main.\nок")).toEqual([["ок", "Ответить «Да»"]]);
    expect(sent("Скажи да или ок, потом продолжим.")).toEqual([]);
  });
  it("не больше 8 на сообщение", () => {
    expect(sent(Array.from({ length: 10 }, () => "ок").join("\n"))).toHaveLength(8);
  });
});
