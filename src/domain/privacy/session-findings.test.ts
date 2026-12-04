import { describe, expect, it } from "vitest";

import type { Finding } from "./detect";
import {
  buildHitsFromFindings,
  collectExactSpans,
  hitId,
  mergeManualHit,
  nextOpenIndex,
  openCount,
  openHits,
  composerHitAtCaret,
  nameSuggestions,
  liveSuggestedNames,
  panelChips,
  prevOpenIndex,
  remapComposerHits,
  remapSuggestedByHit,
  replacementsFromSpans,
  setHitStatus,
  type FindingHit,
} from "./session-findings";

const finding = (start: number, end: number, type: Finding["type"], value: string): Finding => ({
  start,
  end,
  type,
  value,
  confidence: 0.8,
});

function hit(
  partial: Omit<FindingHit, "id" | "origin" | "status"> &
    Partial<Pick<FindingHit, "id" | "origin" | "status">>,
): FindingHit {
  const start = partial.start;
  const end = partial.end;
  return {
    id: partial.id ?? hitId(partial.source, partial.messageId, start, end),
    source: partial.source,
    ...(partial.messageId !== undefined ? { messageId: partial.messageId } : {}),
    start,
    end,
    value: partial.value,
    ...(partial.type ? { type: partial.type } : {}),
    origin: partial.origin ?? "auto",
    status: partial.status ?? "open",
  };
}

describe("session-findings", () => {
  describe("composerHitAtCaret", () => {
    it("находит хит внутри диапазона и сразу после слова", () => {
      const list = [
        hit({ source: "composer", start: 0, end: 6, value: "Сергей" }),
        hit({ source: "composer", start: 10, end: 14, value: "Иван" }),
      ];
      expect(composerHitAtCaret(list, 2)?.value).toBe("Сергей");
      expect(composerHitAtCaret(list, 6)?.value).toBe("Сергей");
      expect(composerHitAtCaret(list, 7)).toBeNull();
      expect(composerHitAtCaret(list, 14)?.value).toBe("Иван");
    });

    it("игнорирует tokenized и message", () => {
      const list = [
        hit({ source: "composer", start: 0, end: 3, value: "abc", status: "tokenized" }),
        hit({ source: "message", messageId: "m1", start: 0, end: 3, value: "abc" }),
      ];
      expect(composerHitAtCaret(list, 1)).toBeNull();
    });
  });

  describe("buildHitsFromFindings", () => {
    it("обрезает пробелы в координатах находки", () => {
      const text = "xx Сергей yy";
      const hits = buildHitsFromFindings(
        text,
        [finding(2, 10, "person", " Сергей ")],
        { source: "composer", isIgnored: () => false },
      );
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ start: 3, end: 9, value: "Сергей" });
    });

    it("собирает open-хиты и помечает игнор по точной форме", () => {
      const text = "8 999 ₽ и 8999 ₽";
      const findings = [
        finding(0, 7, "money", "8 999 ₽"),
        finding(10, 16, "money", "8999 ₽"),
      ];
      const hits = buildHitsFromFindings(text, findings, {
        source: "composer",
        isIgnored: (raw) => raw === "8 999 ₽",
      });
      expect(hits).toHaveLength(2);
      expect(hits[0]).toMatchObject({
        id: "composer::0:7",
        value: "8 999 ₽",
        start: 0,
        end: 7,
        type: "money",
        origin: "auto",
        status: "ignored",
        source: "composer",
      });
      expect(hits[1]).toMatchObject({
        value: "8999 ₽",
        status: "open",
      });
      expect(openCount(hits)).toBe(1);
      expect(openHits(hits).map((item) => item.value)).toEqual(["8999 ₽"]);
    });

    it("пропускает пустые спаны и проставляет messageId", () => {
      const text = "Иван";
      const hits = buildHitsFromFindings(
        text,
        [
          finding(0, 0, "person", ""),
          finding(2, 2, "person", ""),
          finding(0, 4, "person", "Иван"),
        ],
        {
          source: "message",
          messageId: "m1",
          isIgnored: () => false,
        },
      );
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({
        id: "message:m1:0:4",
        messageId: "m1",
        source: "message",
        status: "open",
      });
    });

    it("принимает origin manual", () => {
      const text = "секрет";
      const hits = buildHitsFromFindings(text, [{ start: 0, end: 6, value: "секрет" }], {
        source: "composer",
        origin: "manual",
        isIgnored: () => false,
      });
      expect(hits[0]?.origin).toBe("manual");
      expect(hits[0]?.type).toBeUndefined();
    });
  });

  describe("навигация по open", () => {
    const list: FindingHit[] = [
      hit({ source: "composer", start: 0, end: 1, value: "a", status: "open" }),
      hit({ source: "composer", start: 2, end: 3, value: "b", status: "ignored" }),
      hit({ source: "composer", start: 4, end: 5, value: "c", status: "open" }),
      hit({ source: "composer", start: 6, end: 7, value: "d", status: "tokenized" }),
      hit({ source: "composer", start: 8, end: 9, value: "e", status: "open" }),
    ];

    it("openHits и openCount считают только open", () => {
      expect(openHits(list).map((item) => item.value)).toEqual(["a", "c", "e"]);
      expect(openCount(list)).toBe(3);
    });

    it("next/prev ходят только по open и зацикливаются", () => {
      expect(nextOpenIndex(list, -1)).toBe(0);
      expect(nextOpenIndex(list, 0)).toBe(2);
      expect(nextOpenIndex(list, 2)).toBe(4);
      expect(nextOpenIndex(list, 4)).toBe(0);

      expect(prevOpenIndex(list, 0)).toBe(4);
      expect(prevOpenIndex(list, 4)).toBe(2);
      expect(prevOpenIndex(list, 2)).toBe(0);
      // Стоим на ignored — предыдущий open до него.
      expect(prevOpenIndex(list, 1)).toBe(0);
      expect(nextOpenIndex(list, 1)).toBe(2);
    });

    it("без open возвращают -1", () => {
      const none = list.map((item) => ({ ...item, status: "ignored" as const }));
      expect(nextOpenIndex(none, 0)).toBe(-1);
      expect(prevOpenIndex(none, 0)).toBe(-1);
      expect(openCount(none)).toBe(0);
    });
  });

  describe("mergeManualHit", () => {
    it("добавляет ручной хит и вставляет по порядку start", () => {
      const existing = [
        hit({ source: "composer", start: 0, end: 2, value: "ab", type: "person" }),
        hit({ source: "composer", start: 10, end: 12, value: "cd", type: "money" }),
      ];
      const merged = mergeManualHit(existing, {
        source: "composer",
        start: 5,
        end: 8,
        value: "xyz",
      });
      expect(merged.map((item) => item.value)).toEqual(["ab", "xyz", "cd"]);
      expect(merged[1]).toMatchObject({
        origin: "manual",
        status: "open",
        id: "composer::5:8",
      });
    });

    it("заменяет авто-хит на том же диапазоне ручным open", () => {
      const existing = [
        hit({
          source: "message",
          messageId: "m2",
          start: 3,
          end: 7,
          value: "Иван",
          type: "person",
          status: "ignored",
        }),
      ];
      const merged = mergeManualHit(existing, {
        source: "message",
        messageId: "m2",
        start: 3,
        end: 7,
        value: "Иван",
      });
      expect(merged).toHaveLength(1);
      expect(merged[0]).toMatchObject({
        origin: "manual",
        status: "open",
        messageId: "m2",
        id: "message:m2:3:7",
      });
    });

    it("пустой диапазон не меняет список", () => {
      const existing = [hit({ source: "composer", start: 0, end: 1, value: "a" })];
      expect(mergeManualHit(existing, { source: "composer", start: 2, end: 2, value: "" })).toEqual(
        existing,
      );
    });
  });

  describe("setHitStatus", () => {
    it("меняет статус по id", () => {
      const list = [
        hit({ source: "composer", start: 0, end: 1, value: "a" }),
        hit({ source: "composer", start: 2, end: 3, value: "b" }),
      ];
      const next = setHitStatus(list, list[0]!.id, "ignored");
      expect(next[0]?.status).toBe("ignored");
      expect(next[1]?.status).toBe("open");
      expect(openCount(next)).toBe(1);
    });

    it("неизвестный id оставляет список прежним по содержимому", () => {
      const list = [hit({ source: "composer", start: 0, end: 1, value: "a" })];
      const next = setHitStatus(list, "missing", "tokenized");
      expect(next).toEqual(list);
      expect(next).not.toBe(list);
    });
  });

  describe("liveSuggestedNames", () => {
    it("отбрасывает подсказки хитов, которых уже нет", () => {
      const suggested = new Map([
        ["composer::0:5", "почта1"],
        ["composer::10:20", "сумма1"],
        ["gone::0:3", "имя9"],
      ]);
      expect(
        liveSuggestedNames([{ id: "composer::0:5" }, { id: "composer::10:20" }], suggested),
      ).toEqual(["почта1", "сумма1"]);
    });

    it("пустые хиты — пустой список (stale taken не проходит)", () => {
      const suggested = new Map([["composer::0:5", "почта1"]]);
      expect(liveSuggestedNames([], suggested)).toEqual([]);
    });
  });

  describe("panelChips", () => {
    it("строит две строки: suggested + новые основы; занятые диалога — в row2", () => {
      // Основы приходят уже пронумерованными (suggestBaseNames снаружи).
      const chips = panelChips({
        suggestedName: "сумма2",
        nameBases: ["сумма2", "имя1", "сумма1", "", "компания1"],
        dialogTokenNames: ["сумма1", "телефон1", "имя1", "дата1", "телефон1", "почта1"],
      });
      // suggested первым; основы без имён, уже занятых в диалоге.
      expect(chips.row1).toEqual(["сумма2", "компания1"]);
      expect(chips.row2).toEqual(["сумма1", "телефон1", "имя1", "дата1", "почта1"]);
    });

    it("suggested из диалога не дублируется во второй строке", () => {
      const chips = panelChips({
        suggestedName: "почта1",
        nameBases: ["почта2", "сумма1"],
        dialogTokenNames: ["почта1", "сумма1"],
      });
      expect(chips.row1).toEqual(["почта1", "почта2"]);
      expect(chips.row2).toEqual(["сумма1"]);
    });

    it("без suggested берёт только основы и токены", () => {
      const chips = panelChips({
        nameBases: ["имя2"],
        dialogTokenNames: ["имя1", "счёт1"],
      });
      expect(chips.row1).toEqual(["имя2"]);
      expect(chips.row2).toEqual(["имя1", "счёт1"]);
    });

    it("пустой ввод даёт пустые строки", () => {
      expect(panelChips({})).toEqual({ row1: [], row2: [] });
    });

    it("диалог сохраняет переданный порядок (молодые слева снаружи)", () => {
      const chips = panelChips({
        dialogTokenNames: ["новый", "старый", "средний"],
      });
      expect(chips.row2).toEqual(["новый", "старый", "средний"]);
    });
  });

  describe("remapComposerHits", () => {
    it("сдвигает соседей после замены и помечает пересечения tokenized", () => {
      const list = [
        hit({ source: "composer", start: 0, end: 6, value: "Сергей", type: "person" }),
        hit({ source: "composer", start: 9, end: 13, value: "Иван", type: "person" }),
        hit({
          source: "message",
          messageId: "m1",
          start: 0,
          end: 4,
          value: "Иван",
          type: "person",
        }),
      ];
      // «Сергей» (6) → ⟦имя1⟧ (7)
      const { hits: next, idMap } = remapComposerHits(list, [
        { start: 0, end: 6, insertLen: 7 },
      ]);
      expect(next[0]?.status).toBe("tokenized");
      expect(next[1]).toMatchObject({
        value: "Иван",
        start: 10,
        end: 14,
        status: "open",
        id: "composer::10:14",
      });
      expect(idMap.get(list[1]!.id)).toBe("composer::10:14");
      expect(next[2]).toEqual(list[2]);
    });

    it("переносит подсказки имён на новые id", () => {
      const suggested = new Map([["composer::9:13", "имя2"]]);
      const mapped = remapSuggestedByHit(suggested, new Map([["composer::9:13", "composer::10:14"]]));
      expect(mapped.get("composer::10:14")).toBe("имя2");
      expect(mapped.has("composer::9:13")).toBe(false);
    });
  });

  describe("replacementsFromSpans / collectExactSpans", () => {
    it("обрезает пробелы по краям спана", () => {
      expect(replacementsFromSpans("xx Сергей yy", [{ start: 2, end: 10 }], 7)).toEqual([
        { start: 3, end: 9, insertLen: 7 },
      ]);
    });

    it("пропускает наезжающие спаны", () => {
      expect(
        replacementsFromSpans("abcdefgh", [
          { start: 0, end: 4 },
          { start: 2, end: 6 },
          { start: 4, end: 8 },
        ], 3),
      ).toEqual([
        { start: 0, end: 4, insertLen: 3 },
        { start: 4, end: 8, insertLen: 3 },
      ]);
    });

    it("collectExactSpans находит все вхождения", () => {
      expect(collectExactSpans("а б а", "а")).toEqual([
        { start: 0, end: 1, type: "person" },
        { start: 4, end: 5, type: "person" },
      ]);
      expect(collectExactSpans("нет", "")).toEqual([]);
    });
  });

  describe("nameSuggestions", () => {
    it("фильтрует справочник и диалог по подстроке", () => {
      expect(nameSuggestions("им", ["имя1", "сумма1", "компания1"], ["имя2", "дата1"])).toEqual([
        "имя1",
        "имя2",
      ]);
    });

    it("точное совпадение не дублирует подсказку", () => {
      expect(nameSuggestions("имя1", ["имя1", "имя10"], ["дата1"])).toEqual(["имя10"]);
    });

    it("пустой запрос — без подсказок", () => {
      expect(nameSuggestions("", ["имя1"], ["дата1"])).toEqual([]);
      expect(nameSuggestions("   ", ["имя1"], [])).toEqual([]);
    });
  });
});
