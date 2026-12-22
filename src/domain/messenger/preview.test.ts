import { describe, expect, it } from "vitest";
import { formatRowTime, lastPreview } from "./preview";

describe("превью строки мессенджера", () => {
  it("берёт последнюю текстовую фразу и пропускает мысли", () => {
    const preview = lastPreview(
      [
        { sessionId: "s1", content: "первая", createdAt: 1 },
        { sessionId: "s1", content: "скрытая мысль", createdAt: 3, kind: "thought" },
        { sessionId: "s1", content: "план на неделю", createdAt: 2 },
        { sessionId: "s2", content: "чужой чат", createdAt: 9 },
      ],
      "s1",
    );
    expect(preview).toBe("план на неделю");
  });

  it("обрезает длинную фразу", () => {
    const preview = lastPreview(
      [{ sessionId: "s1", content: "а".repeat(90), createdAt: 1 }],
      "s1",
    );
    expect(preview.endsWith("…")).toBe(true);
    expect(preview.length).toBeLessThan(90);
  });

  it("сегодня показывает часы, в другой день — дату", () => {
    const now = Date.parse("2026-12-22T18:40:00");
    const today = formatRowTime(Date.parse("2026-12-22T09:05:00"), now, "ru");
    const earlier = formatRowTime(Date.parse("2026-12-20T09:05:00"), now, "ru");
    expect(today).toMatch(/\d/);
    expect(earlier).not.toBe(today);
    expect(earlier.length).toBeGreaterThan(0);
  });
});
