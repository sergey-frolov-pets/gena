import { describe, expect, it } from "vitest";

import { highlightSegments, markChatHtml, segmentsText } from "./highlight";

const restore = (token: string) => token.replace(/⟦вклад⟧/gu, "вклад ВТБ");

describe("highlightSegments", () => {
  it("текст без токенов — один обычный кусок", () => {
    expect(highlightSegments("просто текст", false, restore)).toEqual([
      { text: "просто текст", token: false },
    ]);
  });

  it("токены показываются как есть", () => {
    const parts = highlightSegments("перевёл ⟦вклад⟧ вчера", false, restore);
    expect(parts).toEqual([
      { text: "перевёл ", token: false },
      { text: "⟦вклад⟧", token: true },
      { text: " вчера", token: false },
    ]);
    expect(segmentsText(parts)).toBe("перевёл ⟦вклад⟧ вчера");
  });

  it("в режиме значений подсвечен расшифрованный кусок", () => {
    const parts = highlightSegments("перевёл ⟦вклад⟧ вчера", true, restore);
    expect(parts).toEqual([
      { text: "перевёл ", token: false },
      { text: "вклад ВТБ", token: true },
      { text: " вчера", token: false },
    ]);
    expect(segmentsText(parts)).toBe("перевёл вклад ВТБ вчера");
  });

  it("незакрытый токен — обычный текст", () => {
    const parts = highlightSegments("⟦вклад и всё", false, restore);
    expect(parts.some((part) => part.token)).toBe(false);
  });

  it("токен вплотную к краям", () => {
    expect(highlightSegments("⟦вклад⟧", false, restore)).toEqual([
      { text: "⟦вклад⟧", token: true },
    ]);
  });

  it("пустой текст — пустой список", () => {
    expect(highlightSegments("", false, restore)).toEqual([]);
  });

  it("открытое значение подсвечивается отдельно от токена", () => {
    const text = "перевёл вклад ВТБ вчера";
    const start = text.indexOf("вклад ВТБ");
    const parts = highlightSegments(text, false, restore, [
      { start, end: start + "вклад ВТБ".length },
    ]);
    expect(parts).toEqual([
      { text: "перевёл ", token: false },
      { text: "вклад ВТБ", token: false, offer: true },
      { text: " вчера", token: false },
    ]);
    expect(segmentsText(parts)).toBe(text);
  });
  it("пересекающиеся подсветки не наползают друг на друга", () => {
    const text = "вклад ВТБ и ещё";
    const parts = highlightSegments(text, false, restore, [
      { start: 0, end: 6 },
      { start: 3, end: 9 },
    ]);
    expect(segmentsText(parts)).toBe(text);
    expect(parts.filter((part) => part.offer).map((part) => part.text)).toEqual([
      "вклад ",
      "ВТБ",
    ]);
  });
});

describe("highlightSegments: авто-токены и кандидаты", () => {
  it("токен автоскрытия помечен auto", () => {
    const parts = highlightSegments("⟦сумма1⟧", false, () => "", [], (name) => name === "сумма1");
    expect(parts).toEqual([{ text: "⟦сумма1⟧", token: true, auto: true }]);
  });

  it("общий токен помечен shared", () => {
    const parts = highlightSegments(
      "⟦имя⟧",
      false,
      () => "",
      [],
      () => false,
      (name) => name === "имя",
    );
    expect(parts).toEqual([{ text: "⟦имя⟧", token: true, shared: true }]);
  });

  it("общий авто-токен несёт оба флага", () => {
    const parts = highlightSegments(
      "⟦имя1⟧",
      false,
      () => "",
      [],
      () => true,
      () => true,
    );
    expect(parts).toEqual([{ text: "⟦имя1⟧", token: true, auto: true, shared: true }]);
  });

  it("ручной токен auto не получает", () => {
    const parts = highlightSegments("⟦вклад⟧ ⟦сумма1⟧", false, () => "", [], (name) => name === "сумма1");
    expect(parts).toEqual([
      { text: "⟦вклад⟧", token: true },
      { text: " ", token: false },
      { text: "⟦сумма1⟧", token: true, auto: true },
    ]);
  });

  it("находка щита помечена candidate, а не offer", () => {
    const parts = highlightSegments("перевёл 1200 ₽ вчера", false, () => "", [
      { start: 8, end: 14, kind: "candidate" },
    ]);
    expect(parts).toEqual([
      { text: "перевёл ", token: false },
      { text: "1200 ₽", token: false, candidate: true },
      { text: " вчера", token: false },
    ]);
  });

  it("кандидат не перекрывает токен", () => {
    const parts = highlightSegments("⟦сумма1⟧", false, () => "", [
      { start: 0, end: 9, kind: "candidate" },
    ]);
    expect(parts).toEqual([{ text: "⟦сумма1⟧", token: true }]);
  });

  it("кандидат вокруг токена подсвечивает сумму и почту", () => {
    const text = "я ⟦имя1⟧ у меня есть 100 рублей и email sergey@ya.ru";
    const parts = highlightSegments(
      text,
      true,
      (raw) => (raw === "⟦имя1⟧" ? "Сергей" : raw),
      [{ start: 0, end: text.length, kind: "candidate" }],
      () => false,
      () => true,
    );
    const candidates = parts.filter((part) => part.candidate).map((part) => part.text).join("");
    expect(candidates).toContain("100 рублей");
    expect(candidates).toContain("sergey@ya.ru");
    expect(parts.some((part) => part.token && part.text === "Сергей")).toBe(true);
    expect(segmentsText(parts)).toBe("я Сергей у меня есть 100 рублей и email sergey@ya.ru");
  });

  it("сумма текстов не меняется от новых пометок", () => {
    const text = "о ⟦вклад⟧ 1200 ₽ и ещё";
    const parts = highlightSegments(text, false, () => "", [{ start: 12, end: 19, kind: "candidate" }], () => true);
    expect(segmentsText(parts)).toBe(text);
  });
});

describe("markChatHtml: пометки", () => {
  it("авто-токен получает класс is-auto", () => {
    const html = markChatHtml("⟦сумма1⟧", false, () => "", [], (name) => name === "сумма1");
    expect(html).toContain('class="md-token is-auto"');
  });

  it("общий токен получает класс is-shared", () => {
    const html = markChatHtml(
      "⟦имя⟧",
      false,
      () => "",
      [],
      () => false,
      (name) => name === "имя",
    );
    expect(html).toContain('class="md-token is-shared"');
  });

  it("ручной токен без is-auto, кандидат — md-candidate", () => {
    const html = markChatHtml("⟦вклад⟧ 1200 ₽", false, () => "", [
      { start: 9, end: 15, kind: "candidate" },
    ]);
    expect(html).toContain('class="md-token"');
    expect(html).toContain('class="md-candidate"');
  });
});
