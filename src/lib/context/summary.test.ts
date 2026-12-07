import { describe, expect, it } from "vitest";
import {
  cleanSummary,
  projectSummarySource,
  sessionSummarySource,
  summaryInstruction,
  summaryIsFresh,
  transcriptOfProject,
  transcriptOfSession,
} from "@/lib/context/summary";
import type { CachedSummary, Message } from "@/storage/types";

function message(partial: Partial<Message> & { role: Message["role"]; content: string }): Message {
  return {
    id: `m-${partial.content.slice(0, 4)}`,
    sessionId: "s1",
    createdAt: partial.createdAt ?? 1,
    ...partial,
  } as Message;
}

describe("transcriptOfSession", () => {
  it("подписывает роли и пропускает мысли и вызовы инструментов", () => {
    const text = transcriptOfSession({ title: "A" }, [
      message({ role: "user", content: "привет" }),
      message({ role: "assistant", content: "думаю", kind: "thought" }),
      message({ role: "assistant", content: "здравствуйте" }),
    ]);
    expect(text).toBe("Пользователь: привет\n\nАгент: здравствуйте");
  });
});

describe("transcriptOfProject", () => {
  it("каждую сессию под заголовком, пустые пропускает", () => {
    const text = transcriptOfProject([
      { session: { title: "Первая" }, messages: [message({ role: "user", content: "раз" })] },
      { session: { title: "Пустая" }, messages: [] },
      { session: { title: "Вторая" }, messages: [message({ role: "user", content: "два" })] },
    ]);
    expect(text).toContain("### Первая");
    expect(text).toContain("### Вторая");
    expect(text).not.toContain("### Пустая");
  });
});

describe("summaryInstruction", () => {
  it("требует фактов и открытых вопросов", () => {
    const prompt = summaryInstruction("Пенсия", "Пользователь: вклад", "session");
    expect(prompt).toContain("один диалог «Пенсия»");
    expect(prompt).toContain("Открытые вопросы");
    expect(prompt).toContain("Пользователь: вклад");
  });

  it("для проекта формулировка другая", () => {
    expect(summaryInstruction("Gena", "текст", "project")).toContain("несколько диалогов одного проекта");
  });

  it("для инкремента просит обновить прошлое саммари", () => {
    expect(summaryInstruction("Пенсия", "текст", "session", true)).toContain("Обнови саммари");
  });
});

describe("cleanSummary", () => {
  it("снимает блок кода", () => {
    expect(cleanSummary("```markdown\n- пункт\n```")).toBe("- пункт");
  });

  it("обычный текст не трогает", () => {
    expect(cleanSummary("  - пункт  ")).toBe("- пункт");
  });
});

describe("summaryIsFresh", () => {
  it("пустой текст — не свежий", () => {
    expect(summaryIsFresh(undefined, 2)).toBe(false);
    expect(summaryIsFresh({ text: "  ", updatedAt: 1 }, 2)).toBe(false);
  });

  it("stale — не свежий", () => {
    expect(summaryIsFresh({ text: "готово", updatedAt: 1, stale: true, coveredMessageCount: 2 }, 2)).toBe(false);
  });

  it("счётчик совпал — свежий", () => {
    expect(summaryIsFresh({ text: "готово", updatedAt: 1, coveredMessageCount: 3 }, 3)).toBe(true);
  });

  it("после новых сообщений — серый", () => {
    expect(summaryIsFresh({ text: "готово", updatedAt: 1, coveredMessageCount: 2 }, 4)).toBe(false);
  });
});

describe("sessionSummarySource", () => {
  const previous: CachedSummary = {
    text: "- вклад открыт",
    updatedAt: 10,
    coveredMessageCount: 1,
    coveredUntil: 5,
  };

  it("без прошлого саммари отдаёт весь диалог", () => {
    const source = sessionSummarySource({ title: "A" }, [
      message({ role: "user", content: "раз", createdAt: 1 }),
      message({ role: "user", content: "два", createdAt: 8 }),
    ]);
    expect(source.incremental).toBe(false);
    expect(source.body).toContain("раз");
    expect(source.body).toContain("два");
  });

  it("с прошлым саммари отдаёт только новые реплики", () => {
    const source = sessionSummarySource(
      { title: "A" },
      [
        message({ role: "user", content: "раз", createdAt: 1 }),
        message({ role: "user", content: "два", createdAt: 8 }),
      ],
      previous,
    );
    expect(source.incremental).toBe(true);
    expect(source.body).toContain("Предыдущее саммари");
    expect(source.body).toContain("- вклад открыт");
    expect(source.body).toContain("два");
    expect(source.body).not.toContain("Пользователь: раз");
  });
});

describe("projectSummarySource", () => {
  it("инкремент по проекту собирает новые реплики из всех диалогов", () => {
    const source = projectSummarySource(
      "Gena",
      [
        {
          session: { title: "Первая" },
          messages: [
            message({ role: "user", content: "старое", createdAt: 1 }),
            message({ role: "user", content: "новое", createdAt: 20 }),
          ],
        },
        {
          session: { title: "Вторая" },
          messages: [message({ role: "user", content: "тоже старое", createdAt: 2 })],
        },
      ],
      { text: "было", updatedAt: 10, coveredMessageCount: 2, coveredUntil: 5 },
    );
    expect(source.incremental).toBe(true);
    expect(source.body).toContain("Предыдущее саммари проекта");
    expect(source.body).toContain("новое");
    expect(source.body).not.toContain("тоже старое");
  });
});
