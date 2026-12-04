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
  it("пустая и активная оболочки одной высоты", () => {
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
        value: "Сергей",
        name: "имя1",
        row1: ["имя1", "имя2", "компания1"],
        row2: ["вклад", "телефон"],
      },
    });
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
    // Легенда — один ряд из четырёх чипов.
    expect(empty.findAll(".token-name-panel__swatch")).toHaveLength(4);
    expect(empty.findAll(".token-name-panel__strip.is-legend")).toHaveLength(1);
    empty.unmount();
    full.unmount();
  });
});
