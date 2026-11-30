import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { useSelectionBanner } from "./useSelectionBanner";

function setup(entries = [{ id: "1", name: "vtb", value: "ВТБ" }]) {
  const pendingSend = ref(false);
  const total = ref(0);
  const store = useSelectionBanner({
    entries: () => entries,
    tokenSession: () => true,
    pendingSend,
    occurrences: {
      token: ref(""),
      needle: ref(""),
      total,
      current: ref(null),
    },
    t: ((key: string) => key) as never,
  });
  return { pendingSend, total, store };
}

describe("useSelectionBanner", () => {
  it("незнакомое выделение показывает плашку с именем ввода", () => {
    const { store } = setup();
    store.selectionRange.value = { start: 0, end: 9, text: "Сбербанк" };
    expect(store.selectionMatch.value).toBeNull();
    expect(store.selectionBanner.value).toBe(true);
    expect(store.bannerFragment.value).toBe("Сбербанк");
  });

  it("знакомое выделение и больше одного вхождения — плашка про замену", () => {
    const { store } = setup();
    store.selectionRange.value = { start: 0, end: 3, text: "ВТБ" };
    expect(store.selectionMatch.value?.name).toBe("vtb");
    expect(store.selectionBanner.value).toBe(false);
  });

  it("пока ждём подтверждения отправки, плашка молчит", () => {
    const { pendingSend, store } = setup();
    store.selectionRange.value = { start: 0, end: 9, text: "Сбербанк" };
    pendingSend.value = true;
    expect(store.selectionBanner.value).toBe(false);
  });

  it("выделен готовый токен — заменять нечего, но плашка видна", () => {
    const { store } = setup();
    store.selectionRange.value = { start: 0, end: 7, text: "⟦vtb⟧" };
    expect(store.selectionAlreadyToken.value).toBe(true);
    expect(store.selectionBanner.value).toBe(true);
  });

  it("«Другой» на знакомом значении — карточка нового токена, а не замена", () => {
    const { store } = setup();
    store.selectionRange.value = { start: 0, end: 3, text: "ВТБ" };
    store.selectionForcedNew.value = "ВТБ";
    expect(store.selectionMatch.value).toBeNull();
    expect(store.selectionBanner.value).toBe(true);
    // Для другого фрагмента подсказка справочника снова работает.
    store.selectionForcedNew.value = "Сбербанк";
    expect(store.selectionMatch.value?.name).toBe("vtb");
  });

  it("clear сбрасывает выделение и введённое имя", () => {
    const { store } = setup();
    store.selectionRange.value = { start: 0, end: 9, text: "Сбербанк" };
    store.selectionName.value = "sber";
    store.clearSelection();
    expect(store.selectionRange.value).toBeNull();
    expect(store.selectionName.value).toBe("");
  });
});
