import { describe, expect, it } from "vitest";
import {
  autoTokenName,
  autoWordName,
  nameForValue,
  planAutoTokens,
  valueKey,
  wordAt,
  wordOccurrences,
} from "@/domain/privacy/autotoken";
import type { Finding, FindingType } from "@/domain/privacy/detect";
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
  it("сумма становится настоящим токеном ⟦сумма1⟧", () => {
    const text = "Вклад 1 200 000 ₽ до пятницы";
    const plan = planAutoTokens(text, [at(text, "money", "1 200 000 ₽")], null, []);
    expect(plan.text).toBe("Вклад ⟦сумма1⟧ до пятницы");
    expect(plan.hidden).toBe(1);
    expect(plan.create).toEqual([
      { name: "сумма1", value: "1 200 000 ₽", type: "amount", confidence: 0.8 },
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
    expect(plan.text).toBe("⟦сумма1⟧ и ещё ⟦сумма1⟧");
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
    expect(plan.text).toBe("Иван, ⟦сумма1⟧");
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
    expect(plan.text).toBe("⟦сумма⟧ и ⟦сумма1⟧");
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
    expect(plan.text).toBe("⟦телефон1⟧");
    expect(plan.hidden).toBe(1);
  });

  it("ключ значения склеивает пробелы, регистр и формат телефона", () => {
    expect(valueKey("1 200 000 ₽")).toBe(valueKey("1200000 ₽"));
    expect(valueKey("8 999 123-45-67")).toBe(valueKey("89991234567"));
    expect(valueKey("Ivan@Mail.ru")).toBe(valueKey("ivan@mail.ru"));
    expect(valueKey("")).toBe("");
  });

  it("имя для авто-токена всегда с номером, начиная с 1", () => {
    expect(autoTokenName("card", [])).toBe("карта1");
    expect(autoTokenName("card", ["карта"])).toBe("карта1");
    expect(autoTokenName("card", ["карта", "карта1"])).toBe("карта2");
    // Свободный младший номер важнее максимального: «карта2» занята — берём «карта1».
    expect(autoTokenName("card", ["карта2"])).toBe("карта1");
  });

  it("то же значение — то же имя, номер не растёт", () => {
    const assigned = new Map<string, string>();
    const taken: string[] = [];
    const first = nameForValue("Сергей", "person", [], taken, assigned);
    taken.push(first);
    const second = nameForValue("Сергей", "person", [], taken, assigned);
    expect(first).toBe("имя1");
    expect(second).toBe("имя1");
    const other = nameForValue("Иван", "person", [], taken, assigned);
    expect(other).toBe("имя2");
  });

  it("значение из справочника переиспользует имя записи", () => {
    const assigned = new Map<string, string>();
    const entries = [
      {
        id: "t1",
        name: "имя1",
        value: "Сергей",
        variants: ["Сергея"],
        createdAt: 1,
        updatedAt: 1,
      },
    ] satisfies TokenEntry[];
    expect(nameForValue("Сергея", "person", entries, ["имя1"], assigned)).toBe("имя1");
    expect(nameForValue("Сергей", "person", entries, ["имя1"], assigned)).toBe("имя1");
  });

  it("при занятых имя1…имя4 новое значение получает имя5, а Сергей остаётся имя1", () => {
    const assigned = new Map<string, string>();
    const entries = [
      {
        id: "t1",
        name: "имя1",
        value: "Сергей",
        variants: ["Сергея"],
        createdAt: 1,
        updatedAt: 1,
      },
    ] satisfies TokenEntry[];
    const taken = ["имя1", "имя2", "имя3", "имя4"];
    expect(nameForValue("Сергей", "person", entries, taken, assigned)).toBe("имя1");
    expect(nameForValue("Сергея", "person", entries, taken, assigned)).toBe("имя1");
    expect(nameForValue("Иван", "person", entries, taken, assigned)).toBe("имя5");
  });

  it("повторный скан: email сохраняет почта1 из assigned, не уезжает в почта2", () => {
    // Как после send-check: stale taken уже держит почта1, но value помнит имя.
    const assigned = new Map<string, string>([["sergey@ya.ru", "почта1"]]);
    const taken = ["имя1", "сумма2", "почта1"];
    expect(nameForValue("sergey@ya.ru", "email", [], taken, assigned)).toBe("почта1");
  });
  it("слово под кареткой: границы по буквам и цифрам", () => {
    const text = "кот и карта-1 рядом";
    expect(wordAt(text, 2)).toEqual({ start: 0, end: 3 });
    // Тап между символами ставит каретку после буквы — берём символ слева.
    expect(wordAt(text, 3)).toEqual({ start: 0, end: 3 });
    expect(wordAt(text, text.indexOf("карта") + 2)).toEqual({ start: 6, end: 13 });
    expect(wordAt(text, 4)).toBeNull();
    expect(wordAt("", 0)).toBeNull();
  });

  it("вхождения слова ищутся по границам, а не внутри других слов", () => {
    const text = "кот, который и кот";
    expect(wordOccurrences(text, "кот")).toEqual([
      { start: 0, end: 3 },
      { start: 15, end: 18 },
    ]);
    expect(wordOccurrences(text, "ко")).toHaveLength(0);
  });

  it("имя для обычного слова — «слово1», младший свободный номер", () => {
    expect(autoWordName([])).toBe("слово1");
    expect(autoWordName(["слово1"])).toBe("слово2");
    expect(autoWordName(["слово2"])).toBe("слово1");
  });
});
