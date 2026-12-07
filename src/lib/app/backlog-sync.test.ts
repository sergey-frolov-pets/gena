import { describe, expect, it } from "vitest";
import { decideBacklog, diffBacklogLines } from "@/lib/app/backlog-sync";

// Правило синхронизации: одна сторона ушла от базы — её и берём,
// обе ушли — спрашиваем Сергея, ничего не решая за него.
describe("decideBacklog", () => {
  it("совпадающие тексты — синхронизировано", () => {
    expect(decideBacklog({ text: "a", base: "a" }, { text: "a", base: "a" })).toBe("same");
  });

  it("правили только на устройстве — отправляем", () => {
    expect(decideBacklog({ text: "a\nb", base: "a" }, { text: "a", base: "a" })).toBe("push");
  });

  it("правили только на сервере — забираем", () => {
    expect(decideBacklog({ text: "a", base: "a" }, { text: "a\nc", base: "a" })).toBe("pull");
  });

  it("обе стороны ушли от базы — расхождение", () => {
    expect(decideBacklog({ text: "a\nb", base: "a" }, { text: "a\nc", base: "a" })).toBe("conflict");
  });

  it("базы нет и тексты разные — расхождение, а не догадка", () => {
    expect(decideBacklog({ text: "моё" }, { text: "серверное" })).toBe("conflict");
  });

  it("на устройстве пусто, на сервере текст — забираем", () => {
    expect(decideBacklog({ text: "", base: "" }, { text: "пункт", base: "" })).toBe("pull");
  });

  it("пробелы по краям не считаются правкой", () => {
    expect(decideBacklog({ text: " a\n", base: "a" }, { text: "a", base: "a" })).toBe("same");
  });
});

describe("diffBacklogLines", () => {
  it("показывает добавленные и убранные строки", () => {
    const diff = diffBacklogLines("a\nb", "a\nc");
    expect(diff).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "c" },
    ]);
  });

  it("одинаковые тексты — только совпадения", () => {
    expect(diffBacklogLines("a\nb", "a\nb").every((line) => line.kind === "same")).toBe(true);
  });
});
