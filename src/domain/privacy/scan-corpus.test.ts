import { describe, expect, it } from "vitest";

import {
  buildPrivacyScanCorpus,
  isTokenLiteralValue,
  keepValidManualComposerHits,
  mergeComposerSendHits,
  withoutTokenLiteralHits,
} from "@/domain/privacy/scan-corpus";
import type { FindingHit } from "@/domain/privacy/session-findings";

function hit(partial: Partial<FindingHit> & Pick<FindingHit, "start" | "end" | "value">): FindingHit {
  return {
    id: `composer::${partial.start}:${partial.end}`,
    source: "composer",
    origin: "auto",
    status: "open",
    ...partial,
  };
}

describe("buildPrivacyScanCorpus", () => {
  it("черновик первый, пустые сообщения пропускает", () => {
    expect(
      buildPrivacyScanCorpus("привет", [
        { id: "m1", content: "  " },
        { id: "m2", content: "ответ" },
        { id: "m3" },
      ]),
    ).toEqual([
      { source: "composer", text: "привет" },
      { source: "message", messageId: "m2", text: "ответ" },
    ]);
  });

  it("пустой черновик всё равно в корпусе", () => {
    expect(buildPrivacyScanCorpus("", [])).toEqual([{ source: "composer", text: "" }]);
  });
});

describe("isTokenLiteralValue / withoutTokenLiteralHits", () => {
  it("канонический токен — литерал", () => {
    expect(isTokenLiteralValue("⟦имя1⟧")).toBe(true);
    expect(isTokenLiteralValue("Сергей")).toBe(false);
  });

  it("фильтр убирает только литералы", () => {
    const list = [
      hit({ start: 0, end: 6, value: "Сергей" }),
      hit({ start: 7, end: 14, value: "⟦имя1⟧" }),
    ];
    expect(withoutTokenLiteralHits(list).map((item) => item.value)).toEqual(["Сергей"]);
  });
});

describe("mergeComposerSendHits", () => {
  it("сохраняет ручной хит, если диапазон на месте", () => {
    const text = "foo SECRET bar";
    const built = [hit({ start: 0, end: 3, value: "foo", origin: "auto" })];
    const existing = [
      hit({
        id: "composer::4:10",
        start: 4,
        end: 10,
        value: "SECRET",
        origin: "manual",
        status: "open",
      }),
      hit({
        id: "composer::99:100",
        start: 99,
        end: 100,
        value: "x",
        origin: "manual",
      }),
    ];
    const merged = mergeComposerSendHits(built, existing, text);
    expect(merged.map((item) => item.value)).toEqual(["foo", "SECRET"]);
  });

  it("не дублирует id и не тащит tokenized", () => {
    const text = "SECRET";
    const built = [
      hit({ id: "composer::0:6", start: 0, end: 6, value: "SECRET", origin: "auto" }),
    ];
    const existing = [
      hit({
        id: "composer::0:6",
        start: 0,
        end: 6,
        value: "SECRET",
        origin: "manual",
      }),
      hit({
        id: "composer::0:6:tok",
        start: 0,
        end: 6,
        value: "SECRET",
        origin: "manual",
        status: "tokenized",
      }),
    ];
    expect(mergeComposerSendHits(built, existing, text)).toEqual(built);
  });

  it("keepValidManualComposerHits отбрасывает устаревший срез", () => {
    expect(
      keepValidManualComposerHits(
        [
          hit({
            start: 0,
            end: 3,
            value: "foo",
            origin: "manual",
          }),
        ],
        "bar",
      ),
    ).toEqual([]);
  });
});
