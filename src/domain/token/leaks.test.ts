/**
 * Написания, с которыми значение раньше уходило агенту открытым.
 * Все данные вымышленные.
 */
import { describe, expect, it } from "vitest";
import { normalizeTokenForms, parseTokens } from "./format";
import { findOfferSpans, valuesToTokens } from "./substitute";

const person = { name: "имя1", value: "Пётр Йолкин" };
const phone = { name: "телефон1", value: "+7 999 000-11-22" };
const money = { name: "сумма1", value: "1 200 ₽" };
const mask = (text: string, ...entries: { name: string; value: string; caseSensitive?: boolean }[]) =>
  valuesToTokens(text, entries).text;

describe("невидимые различия написания", () => {
  it.each([
    ["неразрывный пробел", "Пётр\u00a0Йолкин"],
    ["двойной пробел", "Пётр  Йолкин"],
    ["перенос строки", "Пётр\nЙолкин"],
    ["е вместо ё", "Петр Йолкин"],
    ["составная й (имена файлов macOS)", "Пётр Йолкин".normalize("NFD")],
    ["мягкий перенос", "Пётр Йол\u00adкин"],
    ["нулевой пробел", "Пётр\u200b Йолкин"],
  ])("%s", (_title, written) => {
    expect(mask(`Клиент ${written}, договор`, person)).toBe("Клиент ⟦имя1⟧, договор");
  });

  it("курсив markdown с подчёркиваниями", () => {
    expect(mask("это _Пётр Йолкин_ пишет", person)).toBe("это _⟦имя1⟧_ пишет");
  });

  it("внутри другого слова значение не ищется", () => {
    const text = "Пётр Йолкина и Йолкин";
    expect(mask(text, person)).toBe(text);
  });
});

describe("номера и суммы в любой группировке", () => {
  it.each(["+79990001122", "89990001122", "8 (999) 000-11-22", "8-999-000-11-22", "999 000 11 22", "+7\u00a0999\u00a0000\u201311\u201322"])(
    "телефон %s",
    (written) => {
      expect(mask(`тел. ${written}.`, phone)).toBe("тел. ⟦телефон1⟧.");
      expect(mask(`(${written})`, phone)).toBe("(⟦телефон1⟧)");
    },
  );

  it("чужой и более длинный номер не трогаем", () => {
    for (const text of ["+7 999 000-11-23", "899900011220", "1.200.3"]) {
      expect(mask(text, phone, money)).toBe(text);
    }
  });

  it("короткая сумма — только со знаком валюты, знак не дублируется", () => {
    expect(mask("1200₽, 1200 ₽ и 1200 штук", money)).toBe("⟦сумма1⟧, ⟦сумма1⟧ и 1200 штук");
  });
});

describe("скобки не прячут значение от подстановки", () => {
  it.each(["[[Пётр Йолкин]]", "{{Пётр Йолкин}}", "⟦Пётр Йолкин⟧"])("%s", (text) => {
    expect(mask(text, person)).toBe("⟦имя1⟧");
  });

  it("одинокая скобка не закрывает текст до следующего токена", () => {
    expect(mask("⟦ Пётр Йолкин и ⟦имя1⟧", person)).toBe("⟦ ⟦имя1⟧ и ⟦имя1⟧");
    expect(parseTokens("⟦ x ⟦имя1⟧").map((token) => token.name)).toEqual(["имя1"]);
  });

  it("имя чужого токена не разбирается на части", () => {
    const entries = [{ name: "банк", value: "ВТБ" }];
    expect(valuesToTokens("⟦вклад ВТБ⟧", entries, undefined, ["вклад ВТБ"]).text).toBe("⟦вклад ВТБ⟧");
  });

  it("код с двойными скобками не портится", () => {
    for (const text of ["if [[ -f x ]]; then", "`{{user}}`", "```\n[[a]]\n```", "{{ user.name }}"]) {
      expect(normalizeTokenForms(text)).toBe(text);
      expect(mask(text, person)).toBe(text);
    }
    expect(mask("{{ имя1 }}", person)).toBe("⟦ имя1 ⟧");
  });
});

it("запись с учётом регистра не выключает соседнюю без учёта", () => {
  const strict = { name: "банк1", value: "Ромб", caseSensitive: true };
  expect(mask("ромб", strict, { name: "банк2", value: "ромб" })).toBe("⟦банк2⟧");
});

it("координаты предложений — в исходном тексте", () => {
  const text = "⟦имя1⟧ и Петр\u00a0\u00a0Йолкин!";
  const [span] = findOfferSpans(text, [person]);
  expect(text.slice(span.start, span.end)).toBe("Петр\u00a0\u00a0Йолкин");
});
