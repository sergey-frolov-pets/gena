/**
 * Гарантия отправки (M7): то, что уходит агенту, не содержит открытых
 * значений, которые щит уже умеет распознавать.
 *
 * Здесь проверяется не ChatView, а связка «детектор → планировщик → текст»:
 * именно она даёт обещание «в агент не уходит сумма открытым текстом».
 */

import { describe, expect, it } from "vitest";

import { planAutoTokens } from "@/domain/privacy/autotoken";
import { keepDeclinedAway, valueHash } from "@/domain/privacy/declined";
import { detectFindings } from "@/domain/privacy/detect";

describe("фиксация при отправке", () => {
  it("сумма и номер карты уходят токенами", async () => {
    const text = "перевёл 1 200 000 ₽ на карту 4111 1111 1111 1111";
    const findings = detectFindings(text);
    const plan = planAutoTokens(text, findings, null, [], []);

    expect(plan.hidden).toBe(2);
    expect(plan.text).not.toContain("1 200 000");
    expect(plan.text).not.toContain("4111 1111");
    expect(plan.text).toContain("⟦");
    expect(plan.create.map((item) => item.name)).toEqual(["сумма1", "карта1"]);
  });

  it("уже существующая запись переиспользуется, дубля нет", async () => {
    const text = "на счёте 1 200 000 ₽";
    const findings = detectFindings(text);
    const existing = [
      {
        id: "t1",
        name: "сумма",
        value: "1200000",
        sessionId: "s1",
        source: "user" as const,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const plan = planAutoTokens(text, findings, null, existing, ["сумма"]);
    expect(plan.create).toEqual([]);
    expect(plan.reused).toEqual(["сумма"]);
    expect(plan.text).toBe("на счёте ⟦сумма⟧");
  });

  it("отказанное значение остаётся открытым — это решение человека", async () => {
    const text = "на счёте 1 200 000 ₽ и ещё 900 ₽";
    const findings = detectFindings(text);
    const declined = new Set([await valueHash("1 200 000 ₽")]);
    const allowed = await keepDeclinedAway(findings, declined);
    const plan = planAutoTokens(text, allowed, null, [], []);
    expect(plan.text).toContain("1 200 000 ₽");
    expect(plan.text).not.toContain("900 ₽");
  });

  it("выключенный тип не скрывается (снятый чип панели)", () => {
    const text = "на счёте 1 200 000 ₽";
    const findings = detectFindings(text);
    const plan = planAutoTokens(text, findings, new Set(), [], []);
    expect(plan.hidden).toBe(0);
    expect(plan.text).toBe(text);
  });
});
