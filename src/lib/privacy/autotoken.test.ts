import { describe, expect, it } from "vitest";
import { autoTokenName, planAutoTokens, valueKey } from "./autotoken";
import type { Finding, FindingType } from "./detect";
import type { TokenEntry } from "@/lib/tokens/registry";

function finding(text: string, type: FindingType, start: number, end: number): Finding {
  return { start, end, type, value: text.slice(start, end), confidence: 0.8 };
}

/** Находка по точному фрагменту: смещения считает indexOf, а не человек. */
function at(text: string, type: FindingType, needle: string, from = 0): Finding {
  const start = text.indexOf(needle, from);
  if (start < 0) throw new Error(`нет фрагмента: ${needle}`);
  return finding(text, type, start, start + needle.length);
}

function entry(name: string, value: string, type?: TokenEntry["type"]): TokenEntry {
  return {
    id: `id-${name}`,
    name,
    value,
    ...(type ? { type } : {}),
    sessionId: "s1",
    shared: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("privacy/autotoken", () => {
  it("сумма становится настоящим токеном ⟦сумма⟧", () => {
    const text = "Вклад 1 200 000 ₽ до пятницы";
    const plan = planAutoTokens(text, [at(text, "money", "1 200 000 ₽")], null, []);
    expect(plan.text).toBe("Вклад ⟦сумма⟧ до пятницы");
    expect(plan.hidden).toBe(1);
    expect(plan.create).toEqual([
      { name: "сумма", value: "1 200 000 ₽", type: "amount", confidence: 0.8 },
    ]);
  });

  it("одно значение дважды — одна запись и один токен", () => {
    const text = "12 000 ₽ и ещё 12 000 ₽";
    const plan = planAutoTokens(
      text,
      [at(text, "money", "12 000 ₽"), at(text, "money", "12 000 ₽", 9)],
      null,
      [],
    );
    expect(plan.text).toBe("⟦сумма⟧ и ещё ⟦сумма⟧");
    expect(plan.create).toHaveLength(1);
    expect(plan.hidden).toBe(2);
  });

  it("значение уже в справочнике — токен переиспользуется", () => {
    const text = "перевёл 1 200 ₽";
    const plan = planAutoTokens(text, [at(text, "money", "1 200 ₽")], null, [
      entry("вклад", "1200 ₽", "amount"),
    ]);
    expect(plan.text).toBe("перевёл ⟦вклад⟧");
    expect(plan.create).toHaveLength(0);
    expect(plan.reused).toEqual(["вклад"]);
  });

  it("имя занято ручной записью — берётся следующее свободное", () => {
    const text = "5 000 ₽";
    const plan = planAutoTokens(text, [at(text, "money", "5 000 ₽")], null, [
      entry("Сумма", "другое", "amount"),
    ]);
    expect(plan.create[0].name).toBe("сумма1");
  });

  it("снятая галочка типа оставляет значение открытым", () => {
    const text = "Иван, 5 000 ₽";
    const plan = planAutoTokens(
      text,
      [at(text, "person", "Иван"), at(text, "money", "5 000 ₽")],
      new Set<FindingType>(["money"]),
      [],
    );
    expect(plan.text).toBe("Иван, ⟦сумма⟧");
    expect(plan.create.map((item) => item.type)).toEqual(["amount"]);
  });

  it("находка внутри готового токена не трогается", () => {
    const text = "⟦сумма⟧ и 7 000 ₽";
    const plan = planAutoTokens(
      text,
      [finding(text, "money", 1, 6), at(text, "money", "7 000 ₽")],
      null,
      [],
    );
    expect(plan.text).toBe("⟦сумма⟧ и ⟦сумма⟧");
    expect(plan.create).toHaveLength(1);
  });

  it("пересекающиеся находки не дают двойной замены", () => {
    const text = "89991234567";
    const plan = planAutoTokens(
      text,
      [at(text, "phone", "89991234567"), finding(text, "account", 2, 9)],
      null,
      [],
    );
    expect(plan.text).toBe("⟦телефон⟧");
    expect(plan.hidden).toBe(1);
  });

  it("ключ значения склеивает пробелы, регистр и формат телефона", () => {
    expect(valueKey("1 200 000 ₽")).toBe(valueKey("1200000 ₽"));
    expect(valueKey("8 999 123-45-67")).toBe(valueKey("89991234567"));
    expect(valueKey("Ivan@Mail.ru")).toBe(valueKey("ivan@mail.ru"));
    expect(valueKey("")).toBe("");
  });

  it("имя для авто-токена идёт от подписи типа", () => {
    expect(autoTokenName("card", [])).toBe("карта");
    expect(autoTokenName("card", ["карта"])).toBe("карта1");
    expect(autoTokenName("card", ["карта", "карта1"])).toBe("карта2");
  });
});
