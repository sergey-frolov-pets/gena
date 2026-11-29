import { describe, expect, it } from "vitest";

import { parseTokens } from "@/domain/token/format";

import type { Finding, FindingType } from "@/domain/privacy/detect";
import { maskPreview, maskValuePreview } from "@/domain/privacy/mask";
import {
  restoreTokenValue,
  toggleType,
  tokenUsedInHistory,
  typeChips,
  visibleFindings,
} from "@/domain/privacy/panel";

function finding(partial: Partial<Finding> & { type: FindingType }): Finding {
  return {
    start: partial.start ?? 0,
    end: partial.end ?? 10,
    type: partial.type,
    value: partial.value ?? "1 200 ₽",
    confidence: partial.confidence ?? 0.8,
  };
}

const findings: Finding[] = [
  finding({ type: "money", start: 0, value: "1 200 000 ₽" }),
  finding({ type: "card", start: 20, value: "4111 1111 1111 1111" }),
  finding({ type: "money", start: 44, value: "500 ₽" }),
];

describe("панель щита: типы", () => {
  it("считает находки по типам в порядке появления", () => {
    const chips = typeChips(findings, new Set());
    expect(chips.map((chip) => [chip.type, chip.count, chip.on])).toEqual([
      ["money", 2, true],
      ["card", 1, true],
    ]);
  });

  it("выключенный тип не пропадает из чипов, но помечен off", () => {
    const chips = typeChips(findings, new Set<FindingType>(["money"]));
    expect(chips.find((chip) => chip.type === "money")?.on).toBe(false);
    expect(chips.find((chip) => chip.type === "card")?.on).toBe(true);
  });

  it("галочка переключается без изменения исходного набора", () => {
    const off = new Set<FindingType>();
    const next = toggleType(off, "card");
    expect(next.has("card")).toBe(true);
    expect(off.size).toBe(0);
    expect(toggleType(next, "card").has("card")).toBe(false);
  });

  it("построчно показываются только включённые типы", () => {
    const visible = visibleFindings(findings, new Set<FindingType>(["card"]));
    expect(visible).toHaveLength(2);
    expect(visible.every((item) => item.type === "money")).toBe(true);
  });
});

describe("панель щита: возврат текста", () => {
  it("возвращает значение во всех вхождениях токена", () => {
    const text = "на вкладе ⟦сумма⟧, ещё ⟦сумма⟧ и хвост";
    const result = restoreTokenValue(text, "сумма", "1 200 ₽");
    expect(result.hits).toBe(2);
    expect(result.text).toBe("на вкладе 1 200 ₽, ещё 1 200 ₽ и хвост");
    expect(parseTokens(result.text)).toHaveLength(0);
  });

  it("токена в тексте нет — текст не меняется", () => {
    const text = "без токенов";
    expect(restoreTokenValue(text, "сумма", "1 200 ₽")).toEqual({ text, hits: 0 });
  });

  it("история с токеном запрещает удаление записи", () => {
    expect(tokenUsedInHistory("отправил ⟦сумма⟧ вчера", "сумма")).toBe(true);
    expect(tokenUsedInHistory("отправил 1 200 ₽ вчера", "сумма")).toBe(false);
  });
});

describe("превью значения", () => {
  it("у суммы открыты только последние две цифры", () => {
    const preview = maskValuePreview("1 200 000 ₽");
    expect(preview.endsWith("₽")).toBe(true);
    expect(preview).toContain("00");
    expect(preview).not.toContain("1 200 000");
  });

  it("карта не выдаёт номер", () => {
    const preview = maskValuePreview("4111 1111 1111 1111");
    expect(preview).not.toContain("4111");
    expect(preview.endsWith("11")).toBe(true);
  });

  it("почта сохраняет домен", () => {
    expect(maskValuePreview("ivan.petrov@mail.ru")).toBe("••••••@mail.ru");
  });

  it("имя и адрес закрыты целиком", () => {
    expect(maskPreview("person", "Иван Петров")).not.toContain("Иван");
    expect(maskPreview("address", "ул. Ленина 5")).not.toContain("Ленина");
  });

  it("пустое значение не ломает панель", () => {
    expect(maskValuePreview("")).toBe("•••");
  });
});
