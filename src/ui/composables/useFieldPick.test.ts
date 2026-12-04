import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useFieldPick } from "./useFieldPick";

function setup(draftText = "ВТБ 100") {
  const draft = ref(draftText);
  const refused = ref<string[]>([]);
  const lookup = vi.fn((_name: string, _start: number) => "ВТБ");
  const remember = vi.fn();
  const applied = vi.fn();
  const redraw = vi.fn();
  const other = vi.fn();
  const store = useFieldPick({
    draft,
    tokenSession: () => true,
    composerEl: () => null,
    hasTokens: () => true,
    ensureTokens: async () => {},
    entries: () => [],
    refused,
    offerKey: (text) => text.trim().toLowerCase(),
    visibleOffset: (offset) => offset,
    draftOffset: (visible) => visible,
    forms: { lookup, remember },
    compact: () => false,
    spellings: () => [],
    onApplied: applied,
    onRedraw: redraw,
    onOther: other,
  });
  return { draft, refused, lookup, remember, applied, redraw, other, store };
}

const plainPick = {
  tokenized: false,
  name: "vtb",
  value: "ВТБ",
  start: 0,
  end: 3,
  text: "ВТБ",
};

describe("useFieldPick", () => {
  it("превращает значение в токен и запоминает форму", () => {
    const { draft, remember, store } = setup();
    store.fieldPick.value = { ...plainPick };
    store.applyFieldPick("token");
    expect(remember).toHaveBeenCalledWith("vtb", 0, "ВТБ");
    expect(draft.value).toBe("⟦vtb⟧ 100");
    expect(store.fieldPick.value).toBeNull();
  });

  it("крестик на значении добавляет отказ и закрывает облачко", () => {
    const { refused, store } = setup();
    store.fieldPick.value = { ...plainPick };
    store.closeFieldPick();
    expect(refused.value).toEqual(["втб"]);
    expect(store.fieldPick.value).toBeNull();
  });

  it("другое написание заменяет фрагмент и не трогает соседей", () => {
    const { draft, store } = setup("ВТБ 100 и ВТБ 200");
    store.fieldPick.value = { ...plainPick };
    store.applyFieldSpelling("ВТБ-банк");
    expect(draft.value).toBe("ВТБ-банк 100 и ВТБ 200");
  });

  it("«Другой» отдаёт фрагмент наружу и закрывает облачко", () => {
    const { other, store } = setup();
    store.fieldPick.value = { ...plainPick };
    store.otherFieldPick();
    expect(other).toHaveBeenCalledWith(expect.objectContaining({ text: "ВТБ", start: 0, end: 3 }));
    expect(store.fieldPick.value).toBeNull();
  });

  it("«Другой» на готовом токене ничего не ломает", () => {
    const { other, store } = setup("⟦vtb⟧ 100");
    store.fieldPick.value = {
      tokenized: true,
      name: "vtb",
      value: "ВТБ",
      start: 0,
      end: 5,
      text: "ВТБ",
    };
    store.otherFieldPick();
    expect(other).not.toHaveBeenCalled();
    expect(store.fieldPick.value).not.toBeNull();
  });

  it("крестик на токене возвращает значение из формы", () => {
    const { draft, store } = setup("⟦vtb⟧ 100");
    store.fieldPick.value = {
      tokenized: true,
      name: "vtb",
      value: "ВТБ",
      start: 0,
      end: 5,
      text: "ВТБ",
    };
    store.closeFieldPick();
    expect(draft.value).toBe("ВТБ 100");
    expect(store.fieldPick.value).toBeNull();
  });

  it("клик мимо не откатывает уже поставленный токен", () => {
    const { draft, store } = setup();
    store.fieldPick.value = { ...plainPick };
    store.applyFieldPick("token");
    expect(draft.value).toBe("⟦vtb⟧ 100");
    store.fieldPick.value = {
      tokenized: true,
      name: "vtb",
      value: "ВТБ",
      start: 0,
      end: 5,
      text: "⟦vtb⟧",
    };
    store.dismissFieldPick();
    expect(draft.value).toBe("⟦vtb⟧ 100");
    expect(store.fieldPick.value).toBeNull();
  });

  it("крестик на токене без формы всё равно ставит значение записи", () => {
    const { draft, lookup, store } = setup("⟦vtb⟧ 100");
    lookup.mockReturnValueOnce("");
    store.fieldPick.value = {
      tokenized: true,
      name: "vtb",
      value: "ВТБ",
      start: 0,
      end: 5,
      text: "⟦vtb⟧",
    };
    store.closeFieldPick();
    expect(draft.value).toBe("ВТБ 100");
  });
});
