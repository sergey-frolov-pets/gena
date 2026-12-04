// @vitest-environment jsdom
/**
 * Smoke: chrome защищённого композера монтируется и пробрасывает события.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import PrivacyComposerChrome from "./PrivacyComposerChrome.vue";

const global = { directives: { tip: {}, longpress: {} } };

describe("PrivacyComposerChrome (smoke)", () => {
  it("держит панель имени и token-row", () => {
    const wrapper = mount(PrivacyComposerChrome, {
      props: {
        panelActive: false,
        panelValue: "",
        panelName: "",
        row1: [],
        row2: [],
        hints: [],
        ignored: false,
        tokenized: false,
        matchCount: 0,
        openHitCount: 0,
        activeOpenIndex: -1,
        pickOpen: false,
        viewValues: true,
      },
      global,
    });
    expect(wrapper.find(".token-name-panel").exists()).toBe(true);
    expect(wrapper.find(".chat-panel__token-row").exists()).toBe(true);
    expect(wrapper.find(".privacy-hit-nav").classes()).toContain("is-empty");
  });

  it("показывает nav при openHitCount > 0", () => {
    const wrapper = mount(PrivacyComposerChrome, {
      props: {
        panelActive: true,
        panelValue: "Сергей",
        panelName: "имя1",
        row1: ["имя1"],
        row2: [],
        hints: [],
        ignored: false,
        tokenized: false,
        matchCount: 2,
        openHitCount: 2,
        activeOpenIndex: 0,
        pickOpen: false,
        viewValues: true,
      },
      global,
    });
    expect(wrapper.find(".privacy-hit-nav").classes()).not.toContain("is-empty");
    expect(wrapper.find(".privacy-hit-nav__count").text()).toBe("2");
  });
});
