// @vitest-environment jsdom
/**
 * Smoke-тест вынесенного композера: компонент монтируется по-настоящему,
 * кнопки на месте и отправляют свои события. Нужен, чтобы перенос из
 * ChatView не разошёлся с шаблоном — юнит-тестов логики для этого мало.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ComposerTokenBar from "./ComposerTokenBar.vue";

/** В приложении директивы регистрирует main.ts; в тесте — пустые заглушки. */
const global = { directives: { tip: {}, longpress: {} } };

describe("ComposerTokenBar (smoke)", () => {
  it("рендерит тулбар с пятью кнопками", () => {
    const wrapper = mount(ComposerTokenBar, {
      props: { pickOpen: false, viewValues: false },
      global,
    });
    expect(wrapper.find('[role="toolbar"]').exists()).toBe(true);
    expect(wrapper.findAll("button")).toHaveLength(5);
  });

  it("каждая кнопка эмитит своё событие", async () => {
    const wrapper = mount(ComposerTokenBar, {
      props: { pickOpen: false, viewValues: false },
      global,
    });
    const buttons = wrapper.findAll("button");
    for (const button of buttons) await button.trigger("click");

    expect(wrapper.emitted("dictionary")).toHaveLength(1);
    expect(wrapper.emitted("togglePick")).toHaveLength(1);
    expect(wrapper.emitted("toggleValues")).toHaveLength(1);
    expect(wrapper.emitted("toggleAuto")).toHaveLength(1);
    expect(wrapper.emitted("exit")).toHaveLength(1);
  });

  it("тумблер автоподсветки показывает включённое состояние", async () => {
    const wrapper = mount(ComposerTokenBar, {
      props: { pickOpen: false, viewValues: false, autoOn: false },
      global,
    });
    const auto = wrapper.findAll("button").at(3);
    expect(auto?.attributes("aria-pressed")).toBe("false");
    await wrapper.setProps({ autoOn: true });
    expect(auto?.attributes("aria-pressed")).toBe("true");
  });

  it("отражает открытый список в aria-expanded", async () => {
    const wrapper = mount(ComposerTokenBar, {
      props: { pickOpen: false, viewValues: false },
      global,
    });
    const trigger = wrapper.get("[data-token-trigger]");
    expect(trigger.attributes("aria-expanded")).toBe("false");

    await wrapper.setProps({ pickOpen: true });
    expect(trigger.attributes("aria-expanded")).toBe("true");
  });
});
