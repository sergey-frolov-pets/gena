import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { useExport, MD_SAVED_HINT_MS, type ExportDeps } from "./useExport";

vi.mock("@/lib/session/session-export", () => ({
  downloadText: vi.fn(),
  sessionToMarkdown: vi.fn(() => "# диалог\n"),
  markdownFileName: vi.fn((title: string) => `${title}.md`),
}));

import { downloadText, markdownFileName, sessionToMarkdown } from "@/lib/session/session-export";

const session = { id: "s1", title: "Вклады" } as never;

function setup(overrides: Partial<ExportDeps> = {}) {
  const listMessages = vi.fn(async () => [{ id: "m1" }] as never[]);
  const closeOthers = vi.fn();
  const deps: ExportDeps = {
    activeSession: () => session,
    listMessages,
    closeOthers,
    ...overrides,
  };
  return { api: useExport(deps), listMessages, closeOthers };
}

describe("useExport", () => {
  beforeEach(() => {
    vi.mocked(downloadText).mockClear();
    vi.mocked(sessionToMarkdown).mockClear();
    vi.mocked(markdownFileName).mockClear();
  });

  it("открытие меню сбрасывает галочку и закрывает соседей", () => {
    const { api, closeOthers } = setup();
    api.withThoughts.value = true;
    api.toggleMenu();
    expect(api.menuOpen.value).toBe(true);
    expect(api.withThoughts.value).toBe(false);
    expect(closeOthers).toHaveBeenCalledTimes(1);
  });

  it("повторное нажатие закрывает меню и никого не трогает", () => {
    const { api, closeOthers } = setup();
    api.toggleMenu();
    api.toggleMenu();
    expect(api.menuOpen.value).toBe(false);
    expect(closeOthers).toHaveBeenCalledTimes(1);
  });

  it("сохранение собирает markdown с флагом размышлений", async () => {
    const { api, listMessages } = setup();
    api.menuOpen.value = true;
    await api.saveSessionMarkdown(true);
    expect(api.menuOpen.value).toBe(false);
    expect(listMessages).toHaveBeenCalledWith("s1");
    expect(sessionToMarkdown).toHaveBeenCalledWith(session, [{ id: "m1" }], { withThoughts: true });
    expect(markdownFileName).toHaveBeenCalledWith("Вклады");
    expect(downloadText).toHaveBeenCalledWith("Вклады.md", "# диалог\n");
    expect(api.saved.value).toBe(true);
  });

  it("без активного диалога ничего не скачивает", async () => {
    const { api, listMessages } = setup({ activeSession: () => undefined });
    await api.saveSessionMarkdown();
    expect(listMessages).not.toHaveBeenCalled();
    expect(downloadText).not.toHaveBeenCalled();
    expect(api.saved.value).toBe(false);
  });

  it("галочка «Сохранено» гаснет по таймеру", async () => {
    vi.useFakeTimers();
    try {
      const { api } = setup();
      await api.saveSessionMarkdown();
      expect(api.saved.value).toBe(true);
      vi.advanceTimersByTime(MD_SAVED_HINT_MS);
      expect(api.saved.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("меню сдвигается внутрь через transform, знак не переворачивается", async () => {
    const { api } = setup();
    // В node нет layout: без элемента функция молча выходит.
    expect(() => api.clampMenu()).not.toThrow();

    const el = {
      style: { transform: "translateX(40px)" },
      getBoundingClientRect: () => ({ left: -16, right: 224, width: 240 }),
    } as unknown as HTMLElement;
    vi.stubGlobal("window", { innerWidth: 360 });
    api.menuEl.value = el;
    api.clampMenu();
    // Левый край −16 → сдвиг вправо на 24 (8 − (−16)); margin-left не трогаем.
    expect(el.style.transform).toBe("translateX(24px)");
    expect((el.style as unknown as Record<string, string>).marginLeft).toBeUndefined();
    vi.unstubAllGlobals();
    await nextTick();
  });

  it("положение пересчитывается при повороте и ресайзе", async () => {
    const { api } = setup();
    const handlers = new Map<string, () => void>();
    vi.stubGlobal("window", {
      innerWidth: 360,
      addEventListener: (name: string, cb: () => void) => handlers.set(name, cb),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    api.menuEl.value = {
      style: { transform: "" },
      getBoundingClientRect: () => ({ left: -16, right: 224, width: 240 }),
    } as unknown as HTMLElement;
    api.toggleMenu();
    await nextTick();
    expect([...handlers.keys()].sort()).toEqual(["orientationchange", "resize"]);
    api.closeMenu();
    await nextTick();
    expect(handlers.size).toBe(0);
    vi.unstubAllGlobals();
  });
});
