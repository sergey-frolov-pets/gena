import { describe, expect, it } from "vitest";

import { detectFindings, type Finding } from "@/domain/privacy/detect";
import { mergeFindings, scanPrivacy } from "@/lib/privacy/scan";
import { highlightSegments } from "@/lib/tokens/highlight";

function finding(
  start: number,
  end: number,
  type: Finding["type"],
  confidence: number,
): Finding {
  return { start, end, type, value: "", confidence };
}

describe("mergeFindings", () => {
  it("непересекающиеся находки сохраняет обе", () => {
    const local = [finding(0, 6, "person", 0.6)];
    const remote = [finding(10, 26, "phone", 0.85)];
    expect(mergeFindings(local, remote)).toHaveLength(2);
  });

  it("при пересечении person не вытесняет phone даже с большей уверенностью", () => {
    const local = [finding(0, 16, "phone", 0.6)];
    const remote = [finding(0, 11, "person", 0.9)];
    const merged = mergeFindings(local, remote);
    expect(merged).toHaveLength(1);
    expect(merged[0].type).toBe("phone");
  });

  it("при пересечении двух размытых побеждает более уверенная", () => {
    const local = [finding(0, 16, "address", 0.6)];
    const remote = [finding(0, 11, "person", 0.9)];
    const merged = mergeFindings(local, remote);
    expect(merged).toHaveLength(1);
    expect(merged[0].type).toBe("person");
  });

  it("при равной уверенности локальная не проигрывает меньшему спану", () => {
    const local = [finding(0, 16, "phone", 0.85)];
    const remote = [finding(0, 11, "person", 0.85)];
    const merged = mergeFindings(local, remote);
    expect(merged).toHaveLength(1);
    expect(merged[0].end).toBe(16);
  });

  it("при равной длине и уверенности побеждает более специфичный тип", () => {
    const local = [finding(0, 4, "money", 0.85)];
    const remote = [finding(0, 4, "card", 0.85)];
    expect(mergeFindings(local, remote)[0].type).toBe("card");
  });

  it("пустые списки — пустой результат", () => {
    expect(mergeFindings([], [])).toEqual([]);
  });

  it("широкий person модели не съедает локальные money и email", () => {
    const text = "я ⟦имя1⟧ у меня есть 100 рублей и ещё у ⟦имя1⟧ емайл sergey@ya.ru";
    const local = detectFindings(text);
    const remote = [
      { start: 0, end: text.length, type: "person" as const, value: text, confidence: 0.95 },
    ];
    const merged = mergeFindings(local, remote);
    expect(merged.some((item) => item.type === "money")).toBe(true);
    expect(merged.some((item) => item.type === "email")).toBe(true);
    expect(merged.some((item) => item.type === "person")).toBe(false);

    const parts = highlightSegments(
      text,
      true,
      (raw) => (raw === "⟦имя1⟧" ? "Сергей" : raw),
      merged.map((item) => ({ start: item.start, end: item.end, kind: "candidate" as const })),
      () => false,
      () => true,
    );
    const candidates = parts.filter((part) => part.candidate).map((part) => part.text).join(" ");
    expect(candidates).toContain("100 рублей");
    expect(candidates).toContain("sergey@ya.ru");
  });
});

describe("scanPrivacy", () => {
  it("model: false — только локальный слой", async () => {
    const outcome = await scanPrivacy("Платёж 1 000 ₽", { model: false });
    expect(outcome.source).toBe("local");
    expect(outcome.findings.some((item) => item.type === "money")).toBe(true);
  });

  it("ненастроенная модель не ломает скан", async () => {
    const outcome = await scanPrivacy("Платёж 1 000 ₽", {
      settings: { enabled: false, address: "", model: "", sealedKey: "" },
    });
    expect(outcome.source).toBe("local");
    expect(outcome.modelError).toBe("disabled");
    expect(outcome.findings.length).toBeGreaterThan(0);
  });
});
