// @vitest-environment jsdom
/**
 * Меню скорости озвучки: чип «1.0×», внутри — переключатель «озвучивать сразу»
 * и список скоростей. Раньше в шапке стояли две отдельные кнопки (динамик и
 * select), и режим авто-озвучки терялся среди действий.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import SpeechRateMenu from "./SpeechRateMenu.vue";

const rates = [1, 1.25, 1.5];

function mountMenu(overrides: Partial<{ rate: number; autoSpeak: boolean }> = {}) {
  return mount(SpeechRateMenu, {
    props: { rate: 1, rates, autoSpeak: false, ...overrides },
  });
}

describe("SpeechRateMenu (smoke)", () => {
  it("чип показывает текущую скорость, меню закрыто", () => {
    const wrapper = mountMenu({ rate: 1.25 });
    expect(wrapper.find(".srm__chip").text()).toContain("1.25×");
    expect(wrapper.find(".srm__menu").exists()).toBe(false);
  });

  it("в меню есть переключатель и все скорости", async () => {
    const wrapper = mountMenu();
    await wrapper.find(".srm__chip").trigger("click");

    const menu = wrapper.find(".srm__menu");
    expect(menu.exists()).toBe(true);
    expect(menu.findAll(".srm__row--toggle")).toHaveLength(1);
    expect(menu.findAll('[role="menuitemradio"]')).toHaveLength(rates.length);
  });

  it("переключатель отдаёт update:auto-speak", async () => {
    const wrapper = mountMenu();
    await wrapper.find(".srm__chip").trigger("click");
    await wrapper.find(".srm__row--toggle").trigger("click");

    expect(wrapper.emitted("update:auto-speak")).toEqual([[true]]);
    // Режим не закрывает меню: скорость выбирают следующим движением.
    expect(wrapper.find(".srm__menu").exists()).toBe(true);
  });

  it("выбор скорости отдаёт update:rate и закрывает меню", async () => {
    const wrapper = mountMenu();
    await wrapper.find(".srm__chip").trigger("click");
    await wrapper.findAll('[role="menuitemradio"]')[2].trigger("click");

    expect(wrapper.emitted("update:rate")).toEqual([[1.5]]);
    expect(wrapper.find(".srm__menu").exists()).toBe(false);
  });

  it("включённая авто-озвучка помечает чип и переключатель", async () => {
    const wrapper = mountMenu({ autoSpeak: true });
    expect(wrapper.find(".srm__chip").classes()).toContain("is-on");
    await wrapper.find(".srm__chip").trigger("click");
    expect(wrapper.find(".srm__row--toggle").attributes("aria-checked")).toBe("true");
  });
});
