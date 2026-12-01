/**
 * Серия замен: что происходит по «галочке», что — по «Заменить все N»
 * и когда серия закрывается сама.
 */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { Message } from "@/storage/types";
import type { OccurrenceTarget } from "@/ui/composables/useOccurrences";
import { useOccurrenceReplace } from "./useOccurrenceReplace";

function setup(options: { secured?: boolean; total?: number; message?: string } = {}) {
  const draft = ref("{город}");
  const messages = ref<Message[]>([
    {
      id: "m1",
      kind: "text",
      role: "assistant",
      content: options.message ?? "Еду в город",
    } as unknown as Message,
  ]);
  const tokenForms = new Map<string, string>();
  const current = ref<OccurrenceTarget | null>(null);
  const index = ref(0);
  const needle = ref("город");
  const token = ref("город");
  const total = ref(options.total ?? 1);
  const caseSensitive = ref(false);
  const notice = ref("");
  const secured = ref(options.secured ?? true);

  const refresh = vi.fn((next = 0) => {
    index.value = next;
    return total.value;
  });
  const finish = vi.fn();
  const ensure = vi.fn(() => Boolean(token.value && needle.value));
  const clearSelection = vi.fn();
  const editMessage = vi.fn(async (id: string, content: string) => ({ id, content }) as never);
  const applySelectionToken = vi.fn(async () => undefined);
  const selectionMatch = ref<{ name: string } | null>(null);

  const api = useOccurrenceReplace({
    draft,
    messages,
    tokenForms,
    tokenSession: () => secured.value,
    series: {
      current,
      index,
      needle,
      token,
      total,
      caseSensitive,
      refresh,
      finish,
      ensure,
    },
    editMessage,
    clearSelection,
    selectionMatch: () => selectionMatch.value,
    applySelectionToken,
    notice,
    t: ((key: string, params?: Record<string, unknown>) =>
      `${key}:${params?.count ?? ""}`) as never,
  });

  return {
    api,
    draft,
    messages,
    tokenForms,
    current,
    index,
    needle,
    token,
    total,
    caseSensitive,
    notice,
    refresh,
    finish,
    ensure,
    clearSelection,
    editMessage,
    applySelectionToken,
    selectionMatch,
    secured,
  };
}

describe("подтверждение «Заменить все»", () => {
  it("вне защищённого режима не спрашиваем", () => {
    const { api, total } = setup({ secured: false, total: 5 });
    api.askReplaceAll();
    expect(api.pendingReplaceAll.value).toBe(false);
    expect(total.value).toBe(5);
  });

  it("одно вхождение — заменяем сразу, без вопроса", () => {
    const { api } = setup({ total: 1 });
    api.askReplaceAll();
    expect(api.pendingReplaceAll.value).toBe(false);
  });

  it("несколько вхождений — фиксируем число на момент вопроса", () => {
    const { api, total } = setup({ total: 3 });
    api.askReplaceAll();
    total.value = 9;
    expect(api.pendingReplaceAll.value).toBe(true);
    expect(api.pendingReplaceAllCount.value).toBe(3);
  });

  it("отказ возвращает всё как было", () => {
    const { api } = setup({ total: 4 });
    api.askReplaceAll();
    api.cancelReplaceAll();
    expect(api.pendingReplaceAll.value).toBe(false);
    expect(api.pendingReplaceAllCount.value).toBe(0);
  });
});

describe("замена текущего вхождения", () => {
  it("в поле: подставляем токен и помним исходную форму", async () => {
    const { api, draft, current, tokenForms, clearSelection, refresh } = setup();
    draft.value = "Еду в город";
    current.value = { scope: "draft", start: 6, end: 11 };
    await api.replaceCurrentOccurrence();
    expect(draft.value).toBe("Еду в ⟦город⟧");
    expect(tokenForms.get("город#0")).toBe("город");
    expect(clearSelection).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith(0);
  });

  it("последнее вхождение закрывает серию", async () => {
    const { api, current, finish, total } = setup();
    current.value = { scope: "draft", start: 0, end: 5 };
    total.value = 0;
    await api.replaceCurrentOccurrence();
    expect(finish).toHaveBeenCalled();
  });

  it("в сообщении: правим ответ агента через editMessage", async () => {
    const { api, current, editMessage, messages } = setup();
    current.value = { scope: "message", messageId: "m1", start: 6, end: 11 };
    await api.replaceCurrentOccurrence();
    expect(editMessage).toHaveBeenCalledWith("m1", "Еду в ⟦город⟧");
    expect(messages.value.length).toBe(1);
  });

  it("правка не удалась — серию не пересчитываем", async () => {
    const { api, current, editMessage, refresh } = setup();
    editMessage.mockResolvedValueOnce(null as never);
    current.value = { scope: "message", messageId: "m1", start: 0, end: 5 };
    await api.replaceCurrentOccurrence();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("пустое имя токена — состояние серии не собирается, поле цело", async () => {
    const { api, current, draft, token } = setup();
    draft.value = "город";
    token.value = "";
    current.value = { scope: "draft", start: 0, end: 5 };
    await api.replaceCurrentOccurrence();
    expect(draft.value).toBe("город");
  });
});

describe("замена всех вхождений", () => {
  it("поле и лента разом, с отчётом о числе", async () => {
    const { api, draft, editMessage, notice, finish } = setup({ total: 2 });
    draft.value = "город и город";
    await api.replaceAllOccurrences();
    expect(draft.value).toBe("⟦город⟧ и ⟦город⟧");
    expect(editMessage).toHaveBeenCalledWith("m1", "Еду в ⟦город⟧");
    expect(notice.value).toBe("chat.tokens.replaced:3");
    expect(finish).toHaveBeenCalled();
  });

  it("вне защищённого режима лента не меняется", async () => {
    const { api, draft, editMessage, notice, secured } = setup({ secured: false });
    secured.value = false;
    draft.value = "город";
    await api.replaceAllOccurrences();
    expect(draft.value).toBe("город");
    expect(editMessage).not.toHaveBeenCalled();
    expect(notice.value).toBe("");
  });

  it("регистр учитывается, если так выбрано", async () => {
    const { api, draft, caseSensitive } = setup({ total: 1 });
    caseSensitive.value = true;
    draft.value = "Город и город";
    await api.replaceAllOccurrences();
    expect(draft.value).toBe("Город и ⟦город⟧");
  });

  it("неудачная правка сообщения не попадает в счёт", async () => {
    const { api, draft, editMessage, notice } = setup({ total: 1 });
    editMessage.mockResolvedValueOnce(null as never);
    draft.value = "город";
    await api.replaceAllOccurrences();
    expect(notice.value).toBe("chat.tokens.replaced:1");
  });
});

describe("клик по галочке", () => {
  it("одно вхождение без выделения — шаг серии", async () => {
    const { api, current, total, applySelectionToken } = setup({ total: 1 });
    current.value = { scope: "draft", start: 0, end: 5 };
    total.value = 1;
    api.onReplaceClick();
    await Promise.resolve();
    expect(applySelectionToken).not.toHaveBeenCalled();
  });

  it("выделение есть — ставим токен вместо фрагмента", () => {
    const { api, total, selectionMatch, applySelectionToken } = setup({ total: 1 });
    total.value = 1;
    selectionMatch.value = { name: "город" };
    api.onReplaceClick();
    expect(applySelectionToken).toHaveBeenCalledWith("город");
  });

  it("несколько вхождений — заменяем по одному", async () => {
    const { api, current, total, selectionMatch, applySelectionToken } = setup({ total: 3 });
    total.value = 3;
    selectionMatch.value = { name: "город" };
    current.value = { scope: "draft", start: 0, end: 5 };
    api.onReplaceClick();
    await Promise.resolve();
    expect(applySelectionToken).not.toHaveBeenCalled();
  });
});

describe("закрытие серии", () => {
  it("вхождений не осталось — плашка закрывается", () => {
    const { api, total, finish } = setup();
    total.value = 0;
    api.settleOccurrences();
    expect(finish).toHaveBeenCalled();
  });

  it("вхождения есть — плашка ждёт", () => {
    const { api, total, finish } = setup();
    total.value = 2;
    api.settleOccurrences();
    expect(finish).not.toHaveBeenCalled();
  });
});
