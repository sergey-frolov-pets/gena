import { describe, expect, it } from "vitest";
import { mergeProjectPreamble, projectPreambleParts } from "@/lib/project/project-preamble";

describe("projectPreambleParts", () => {
  it("без проекта — пусто", () => {
    expect(projectPreambleParts(undefined)).toEqual([]);
    expect(projectPreambleParts(null)).toEqual([]);
  });

  it("контекст подставляется всегда, если есть текст", () => {
    const parts = projectPreambleParts({
      id: "p1",
      name: "Gena",
      context: "  термины  ",
    });
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      kind: "project",
      mode: "full",
      title: "Gena · контекст",
      body: "термины",
    });
  });

  it("саммари и беклог — только по галочкам", () => {
    const base = {
      id: "p1",
      name: "Gena",
      summary: { text: "выжимка", updatedAt: 1 },
      backlog: "## Сделано\n- a",
    };
    expect(projectPreambleParts(base)).toEqual([]);
    expect(projectPreambleParts({ ...base, injectSummary: true })).toHaveLength(1);
    expect(projectPreambleParts({ ...base, injectBacklog: true })).toHaveLength(1);
    expect(
      projectPreambleParts({ ...base, injectSummary: true, injectBacklog: true }),
    ).toHaveLength(2);
  });

  it("пустые тексты при включённых галочках пропускает", () => {
    expect(
      projectPreambleParts({
        id: "p1",
        name: "Gena",
        injectSummary: true,
        injectBacklog: true,
        summary: { text: "  ", updatedAt: 1 },
        backlog: "\n",
      }),
    ).toEqual([]);
  });
});

describe("mergeProjectPreamble", () => {
  it("добавляет преамбулу перед чипами", () => {
    const merged = mergeProjectPreamble(
      [{ kind: "project", mode: "full", title: "A · контекст", body: "ctx" }],
      [{ kind: "session", mode: "summary", title: "Диалог", body: "s" }],
    );
    expect(merged.map((part) => part.title)).toEqual(["A · контекст", "Диалог"]);
  });

  it("не дублирует саммари проекта, уже приложенное чипом", () => {
    const merged = mergeProjectPreamble(
      [
        { kind: "project", mode: "summary", title: "Gena", body: "выжимка" },
        { kind: "project", mode: "full", title: "Gena · беклог", body: "- a" },
      ],
      [{ kind: "project", mode: "summary", title: "Gena", body: "выжимка" }],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0].title).toBe("Gena · беклог");
    expect(merged[1].mode).toBe("summary");
  });
});
