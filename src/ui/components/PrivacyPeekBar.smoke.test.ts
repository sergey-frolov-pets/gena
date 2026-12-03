// @vitest-environment jsdom
/**
 * Smoke-тест полоски ПД над полем: два состояния и их события.
 *
 * Полоска — единственное место решения на телефоне, поэтому проверяем, что
 * «найдено» и «скрыто» не путаются, а «Отменить» приходит со своим событием.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import PrivacyPeekBar from "./PrivacyPeekBar.vue";

describe("PrivacyPeekBar (smoke)", () => {
  it("без находок и без скрытия не рендерит ничего", () => {
    const wrapper = mount(PrivacyPeekBar, { props: { count: 0, hidden: null, hiddenCount: 0 } });
    expect(wrapper.find(".privacy-peek").exists()).toBe(false);
  });

  it("показывает счётчик, две кнопки решения и крестик", async () => {
    const wrapper = mount(PrivacyPeekBar, { props: { count: 3, hidden: null, hiddenCount: 0 } });
    expect(wrapper.text()).toContain("3");
    const buttons = wrapper.findAll(".privacy-peek__btn");
    expect(buttons).toHaveLength(2);
    await buttons[0]!.trigger("click");
    await buttons[1]!.trigger("click");
    expect(wrapper.emitted("hideAll")).toHaveLength(1);
    expect(wrapper.emitted("markup")).toHaveLength(1);
    await wrapper.get(".privacy-peek__close").trigger("click");
    expect(wrapper.emitted("dismiss")).toHaveLength(1);
  });

  it("крестик закрывает полоску и не забирает фокус у поля", async () => {
    const wrapper = mount(PrivacyPeekBar, {
      props: { count: 0, hidden: "телефон1", hiddenCount: 1 },
    });
    await wrapper.get(".privacy-peek__close").trigger("click");
    expect(wrapper.emitted("dismiss")).toHaveLength(1);
    // pointerdown по кнопке отменяем: иначе клавиатура схлопывается и экран прыгает.
    const press = new Event("pointerdown", { bubbles: true, cancelable: true });
    wrapper.get(".privacy-peek__close").element.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it("после скрытия зовёт откат", async () => {
    const wrapper = mount(PrivacyPeekBar, {
      props: { count: 0, hidden: "телефон1", hiddenCount: 1 },
    });
    expect(wrapper.text()).toContain("телефон1");
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("undo")).toHaveLength(1);
  });

  it("групповое скрытие показывает счётчик вместо имени", () => {
    const wrapper = mount(PrivacyPeekBar, {
      props: { count: 0, hidden: "", hiddenCount: 4 },
    });
    expect(wrapper.text()).toContain("4");
    expect(wrapper.find(".privacy-peek.is-hidden").exists()).toBe(true);
  });
});
