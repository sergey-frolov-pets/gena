/**
 * Поле в режиме токенов: перекодировка каретки, набор и вставка канона.
 *
 * Проверяем границу «поле ⇄ черновик»: человек видит значения, а в черновик,
 * на диск и в запрос уходит `⟦имя⟧`; поле при наборе не переписывается,
 * каретка после вставки встаёт по показанной форме.
 */
import { nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import type { TokenTrigger } from "@/domain/token/trigger";
import type { TokenEntry } from "@/lib/tokens/registry";
import { useTokenComposer } from "./useTokenComposer";

const entries = [
  { id: "t1", name: "город", value: "Москва" },
  { id: "t2", name: "жена", value: "Инна" },
] as unknown as TokenEntry[];

function textarea(value: string, caret: number) {
  return {
    value,
    selectionStart: caret,
    selectionEnd: caret,
    focus: vi.fn(),
    setSelectionRange: vi.fn(),
  } as unknown as HTMLTextAreaElement;
}

function setup(
  options: {
    visible?: boolean;
    text?: string;
    area?: HTMLTextAreaElement | null;
    selection?: boolean;
  } = {},
) {
  const draft = ref(options.text ?? "");
  const visible = ref(options.visible ?? true);
  const area = ref<HTMLTextAreaElement | null>(options.area ?? null);
  const composerField = ref("");
  const trigger = ref<TokenTrigger | null>(null);
  const pickOpen = ref(true);
  const compact = ref(false);
  const open = ref(true);
  const forms = new Map<string, string>();
  const fromField: string[] = [];
  const selection = ref(options.selection ?? false);

  const openComposer = vi.fn(() => {
    open.value = true;
  });
  const ensureTokens = vi.fn(async () => undefined);
  const soon = vi.fn();

  const api = useTokenComposer({
    draft: () => draft.value,
    composerEl: () => area.value,
    composerField: () => composerField.value,
    displayValues: () => visible.value,
    entries: () => entries,
    tokenForms: () => forms,
    tokenLookup: (name) => entries.find((entry) => entry.name === name)?.value,
    tokenTrigger: () => trigger.value,
    tokenPickOpen: () => pickOpen.value,
    setDraft: (text) => {
      draft.value = text;
    },
    setDraftFromField: (text) => {
      fromField.push(text);
      draft.value = text;
    },
    setTokenTrigger: (value) => {
      trigger.value = value;
    },
    setTokenPickOpen: (value) => {
      pickOpen.value = value;
    },
    compact: () => compact.value,
    composerOpen: () => open.value,
    openComposer,
    hasSelection: () => false,
    hasComposerSelection: () => selection.value,
    onComposerSelectSoon: soon,
    ensureTokens,
  });

  return {
    api,
    draft,
    area,
    trigger,
    pickOpen,
    compact,
    open,
    forms,
    fromField,
    selection,
    openComposer,
    ensureTokens,
    soon,
  };
}

describe("каретка между полем и черновиком", () => {
  it("без режима значений смещение не меняется", () => {
    const { api } = setup({ visible: false });
    expect(api.toDraftOffset("Москва", 3)).toBe(3);
    expect(api.toVisibleOffset("⟦город⟧", 5)).toBe(5);
  });

  it("значение в поле считается длиной токена в черновике", () => {
    const { api } = setup();
    // «Москва» (6) → «⟦город⟧» (7)
    expect(api.toDraftOffset("Москва", 6)).toBe(7);
    expect(api.toVisibleOffset("⟦город⟧", 7)).toBe(6);
  });
});

describe("набор в поле", () => {
  it("значение превращается в токен", () => {
    const { api, draft, fromField } = setup({ text: "" });
    api.onComposerInput({ target: { value: "Москва", selectionStart: 6 } } as never);
    expect(draft.value).toBe("⟦город⟧");
    expect(fromField).toEqual(["⟦город⟧"]);
  });

  it("тот же черновик повторно не переписывается", () => {
    const { api, fromField } = setup({ text: "⟦город⟧" });
    api.onComposerInput({ target: { value: "Москва", selectionStart: 6 } } as never);
    expect(fromField).toEqual([]);
  });

  it("незнакомое значение остаётся текстом", () => {
    const { api, draft } = setup({ text: "" });
    api.onComposerInput({ target: { value: "Тверь", selectionStart: 5 } } as never);
    expect(draft.value).toBe("Тверь");
  });

  it("подсказка ⟦… подгружает справочник", () => {
    const { api, trigger, ensureTokens } = setup({ text: "" });
    api.onComposerInput({ target: { value: "⟦го", selectionStart: 3 } } as never);
    expect(trigger.value).toEqual({ start: 0, query: "го" });
    expect(ensureTokens).toHaveBeenCalled();
  });

  it("закрытый токен подсказку не открывает", () => {
    const { api, trigger, ensureTokens } = setup({ text: "" });
    api.onComposerInput({ target: { value: "⟦го⟧", selectionStart: 4 } } as never);
    expect(trigger.value).toBeNull();
    expect(ensureTokens).not.toHaveBeenCalled();
  });

  it("выделение пересчитывается после обновления черновика", () => {
    const { api, selection, soon } = setup({ text: "" });
    selection.value = true;
    api.onComposerInput({ target: { value: "Инна", selectionStart: 4 } } as never);
    expect(soon).toHaveBeenCalledTimes(1);
  });
});

describe("вставка канона", () => {
  it("без поля токен встаёт в конец черновика", async () => {
    const { api, draft } = setup({ text: "Привет, " });
    api.insertTokenName("город");
    await nextTick();
    expect(draft.value).toBe("Привет, ⟦город⟧");
  });

  it("открытая подсказка заменяется целиком", async () => {
    const { api, draft, trigger, pickOpen } = setup({ text: "⟦го" });
    trigger.value = { start: 0, query: "го" };
    api.insertTokenName("город");
    await nextTick();
    expect(draft.value).toBe("⟦город⟧");
    expect(trigger.value).toBeNull();
    expect(pickOpen.value).toBe(false);
  });

  it("на узком экране поле раскрывается", async () => {
    const { api, compact, open, openComposer } = setup({ text: "" });
    compact.value = true;
    open.value = false;
    api.insertTokenName("жена");
    await nextTick();
    expect(openComposer).toHaveBeenCalledTimes(1);
  });

  it("каретка встаёт по видимой форме значения", async () => {
    const { api, area, draft } = setup({ text: "" });
    const el = textarea("", 0);
    area.value = el;
    api.insertTokenName("город");
    await nextTick();
    await nextTick();
    expect(draft.value).toBe("⟦город⟧");
    expect(el.focus).toHaveBeenCalled();
    // «⟦город⟧» показан как «Москва» — каретка после шестого символа.
    expect(el.setSelectionRange).toHaveBeenCalledWith(6, 6);
  });

  it("вставка в конец не теряет запомненную форму соседа", async () => {
    const { api, draft, forms } = setup({ text: "⟦город⟧" });
    forms.set("город#0", "Москва");
    api.insertTokenName("жена");
    await nextTick();
    expect(draft.value).toBe("⟦город⟧ ⟦жена⟧");
    expect(forms.get("город#0")).toBe("Москва");
  });
});
