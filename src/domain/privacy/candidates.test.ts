import { describe, expect, it } from "vitest";

import type { Finding } from "./detect";
import {
  buildCandidates,
  candidateAt,
  findingsOfValue,
  planCandidateMask,
} from "./candidates";
import type { TokenEntry } from "@/lib/tokens/registry";

const finding = (start: number, end: number, type: Finding["type"], value: string): Finding => ({
  start,
  end,
  type,
  value,
  confidence: 0.8,
});

const entry = (name: string, value: string): TokenEntry => ({
  id: name,
  name,
  value,
  type: "amount",
  source: "user",
  createdAt: 0,
  updatedAt: 0,
});

describe("кандидаты автоподсветки", () => {
  it("группирует формы одного значения под одним именем", () => {
    const text = "вклад 1 200 ₽ и снова 1200 ₽";
    const findings = [
      finding(6, 13, "money", "1 200 ₽"),
      finding(22, 28, "money", "1200 ₽"),
    ];
    const list = buildCandidates(text, findings, [], [], () => false);
    expect(list).toHaveLength(1);
    expect(list[0].count).toBe(2);
    expect(list[0].name).toBe("сумма1");
    expect(list[0].start).toBe(6);
  });

  it("разным значениям даёт разные номера", () => {
    const text = "100 ₽ и +7 916 123-45-67";
    const findings = [
      finding(0, 5, "money", "100 ₽"),
      finding(8, 24, "phone", "+7 916 123-45-67"),
    ];
    const list = buildCandidates(text, findings, [], [], () => false);
    expect(list.map((item) => item.name)).toEqual(["сумма1", "телефон1"]);
  });

  it("берёт имя существующей записи и учитывает занятые имена", () => {
    const text = "100 ₽";
    const list = buildCandidates(
      text,
      [finding(0, 5, "money", "100 ₽")],
      [entry("сумма7", "100 ₽")],
      ["сумма7"],
      () => false,
    );
    expect(list[0].name).toBe("сумма7");
    const other = buildCandidates(
      "200 ₽",
      [finding(0, 5, "money", "200 ₽")],
      [],
      ["сумма1"],
      () => false,
    );
    expect(other[0].name).toBe("сумма2");
  });

  it("игнор считается по точной форме, а не по значению", () => {
    const text = "8 999 ₽ и 8999 ₽";
    const findings = [
      finding(0, 7, "money", "8 999 ₽"),
      finding(10, 16, "money", "8999 ₽"),
    ];
    // Обе формы — одно значение, но отвергнута только первая.
    const split = buildCandidates(text, findings, [], [], (raw) => raw === "8 999 ₽");
    expect(split).toHaveLength(1);
    expect(split[0].count).toBe(2);
    expect(split[0].ignored).toBe(false);
    // Группа считается отвергнутой, только когда отвергнуты все написания.
    const full = buildCandidates(
      "100 ₽ и 200 ₽",
      [finding(0, 5, "money", "100 ₽"), finding(9, 14, "money", "200 ₽")],
      [],
      [],
      (raw) => raw === "100 ₽",
    );
    expect(full.map((item) => item.ignored)).toEqual([true, false]);
  });

  it("находит находку под кареткой", () => {
    const findings = [finding(6, 13, "money", "1 200 ₽")];
    expect(candidateAt(findings, 8)?.start).toBe(6);
    expect(candidateAt(findings, 13)).toBeNull();
  });

  it("собирает все вхождения значения", () => {
    const text = "1 200 ₽ и 1200 ₽";
    const findings = [
      finding(0, 7, "money", "1 200 ₽"),
      finding(10, 16, "money", "1200 ₽"),
    ];
    expect(findingsOfValue(text, findings, findings[0])).toHaveLength(2);
  });
});

describe("план замены кандидата", () => {
  it("скрывает все вхождения под предложенным именем", () => {
    const text = "1 200 ₽ и 1200 ₽";
    const plan = planCandidateMask(
      text,
      [
        { start: 0, end: 7, type: "money" },
        { start: 10, end: 16, type: "money" },
      ],
      "сумма1",
      "amount",
      [],
      [],
    );
    expect(plan.hidden).toBe(2);
    expect(plan.text).toBe("⟦сумма1⟧ и ⟦сумма1⟧");
    expect(plan.create).toEqual([{ name: "сумма1", value: "1 200 ₽", type: "amount" }]);
  });

  it("переиспользует запись с тем же значением", () => {
    const plan = planCandidateMask(
      "100 ₽",
      [{ start: 0, end: 5, type: "money" }],
      "сумма9",
      "amount",
      [entry("сумма3", "100 ₽")],
      ["сумма3"],
    );
    expect(plan.name).toBe("сумма3");
    expect(plan.create).toEqual([]);
    expect(plan.text).toBe("⟦сумма3⟧");
  });

  it("явный выбор существующего имени привязывает другую форму к нему", () => {
    // «Сергея» → чип «Сергей»: не плодим Сергей2, вызывающий добавит variant.
    const person = (name: string, value: string): TokenEntry => ({
      ...entry(name, value),
      type: "person",
    });
    const plan = planCandidateMask(
      "видел Сергея",
      [{ start: 6, end: 12, type: "person" }],
      "Сергей",
      "person",
      [person("Сергей", "Сергей")],
      ["Сергей"],
    );
    expect(plan.name).toBe("Сергей");
    expect(plan.create).toEqual([]);
    expect(plan.text).toBe("видел ⟦Сергей⟧");
  });

  it("обрезает пробелы по краям спана", () => {
    const plan = planCandidateMask(
      " 100 ₽ ",
      [{ start: 0, end: 7, type: "money" }],
      "сумма1",
      "amount",
      [],
      [],
    );
    expect(plan.text).toBe(" ⟦сумма1⟧ ");
    expect(plan.create[0]?.value).toBe("100 ₽");
  });

  it("не трогает уже стоящие токены", () => {
    const text = "⟦сумма1⟧ и 200 ₽";
    const plan = planCandidateMask(
      text,
      [{ start: 11, end: 16, type: "money" }],
      "сумма2",
      "amount",
      [],
      ["сумма1"],
    );
    expect(plan.text).toBe("⟦сумма1⟧ и ⟦сумма2⟧");
    expect(plan.hidden).toBe(1);
  });
  it("обычное слово без типа находки становится записью generic", () => {
    const text = "кот и кот";
    const plan = planCandidateMask(
      text,
      [
        { start: 0, end: 3 },
        { start: 6, end: 9 },
      ],
      "любимец",
      "generic",
      [],
      [],
    );
    expect(plan.text).toBe("⟦любимец⟧ и ⟦любимец⟧");
    expect(plan.hidden).toBe(2);
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]).toMatchObject({ name: "любимец", value: "кот", type: "generic" });
  });

  it("без имени обычное слово получает «слово1»", () => {
    const plan = planCandidateMask("кот", [{ start: 0, end: 3 }], "", "generic", [], []);
    expect(plan.name).toBe("слово1");
  });

  it("явный выбор занятого имени не перенумеровывает (имя1 → не имя5)", () => {
    // Запись есть в taken, но не передана в entries (узкий фильтр сессии):
    // раньше planCandidateMask делал имя5. Выбор «имя1» священен.
    const plan = planCandidateMask(
      "видел Сергея",
      [{ start: 6, end: 12, type: "person" }],
      "имя1",
      "person",
      [],
      ["имя1", "имя2", "имя3", "имя4"],
    );
    expect(plan.name).toBe("имя1");
    expect(plan.create).toEqual([]);
    expect(plan.text).toBe("видел ⟦имя1⟧");
  });

  it("то же значение из variants переиспользует имя без ренумера", () => {
    const plan = planCandidateMask(
      "видел Сергея",
      [{ start: 6, end: 12, type: "person" }],
      "имя9",
      "person",
      [{ ...entry("имя1", "Сергей"), type: "person", variants: ["Сергея"] }],
      ["имя1", "имя2", "имя3", "имя4"],
    );
    expect(plan.name).toBe("имя1");
    expect(plan.create).toEqual([]);
  });
});
