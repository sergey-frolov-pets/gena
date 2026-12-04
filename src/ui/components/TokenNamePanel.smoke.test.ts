// @vitest-environment jsdom
/**
 * Оболочка панели имени держит фиксированную высоту: появление чипов
 * не должно раздувать блок (иначе прыгает лента над композером).
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import TokenNamePanel from "./TokenNamePanel.vue";
import { TOKEN_NAME_PANEL_HEIGHT_PX } from "./token-name-panel";

describe("TokenNamePanel shell", () => {
  it("пустая и активная оболочки одной высоты; значение над полем имени", () => {
    const empty = mount(TokenNamePanel, {
      props: {
        active: false,
        value: "",
        name: "",
        row1: [],
        row2: [],
      },
    });
    const full = mount(TokenNamePanel, {
      props: {
        active: true,
        value: "sergey@ya.ru",
        name: "почта6",
        row1: ["почта6", "имя2", "компания1"],
        row2: ["имя1", "телефон"],
        matchCount: 2,
      },
    });
    expect(full.text()).toContain("Hide all 2");
    const emptyHeight = (empty.element as HTMLElement).style.height;
    const fullHeight = (full.element as HTMLElement).style.height;
    expect(emptyHeight).toBe(fullHeight);
    expect(emptyHeight).toBe(`${TOKEN_NAME_PANEL_HEIGHT_PX}px`);
    expect(empty.classes()).not.toContain("is-active");
    expect(full.classes()).toContain("is-active");
    expect(empty.text()).toContain("Highlight colors");
    expect(empty.text()).toContain("Finding");
    expect(empty.text()).toContain("Token");
    expect(empty.text()).toContain("Shared");
    expect(empty.text()).not.toContain("Manual");
    // Легенда — один ряд из четырёх чипов (ряд действий).
    expect(empty.findAll(".token-name-panel__swatch")).toHaveLength(4);
    expect(empty.find(".token-name-panel__row.is-legend").exists()).toBe(true);

    const valueEl = full.find(".token-name-panel__value");
    const inputEl = full.find(".token-name-panel__input");
    expect(valueEl.exists()).toBe(true);
    expect(inputEl.exists()).toBe(true);
    expect(valueEl.text()).toBe("sergey@ya.ru");
    // Значение в первом ряду, поле имени — во втором (не в одной строке).
    const valueRow = valueEl.element.closest(".token-name-panel__row");
    const actionsRow = inputEl.element.closest(".token-name-panel__row");
    expect(valueRow).not.toBeNull();
    expect(actionsRow).not.toBeNull();
    expect(valueRow).not.toBe(actionsRow);
    expect(valueRow?.classList.contains("is-value")).toBe(true);
    expect(actionsRow?.classList.contains("is-actions")).toBe(true);

    empty.unmount();
    full.unmount();
  });
});
