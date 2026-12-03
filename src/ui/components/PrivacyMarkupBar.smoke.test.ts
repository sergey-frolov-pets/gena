// @vitest-environment jsdom
/**
 * Smoke-тест полоски разметки ПД над полем ввода.
 *
 * Полоска ничего не считает сама: проверяем, что видно (фрагмент целиком и
 * предложенное имя) и какое событие уходит при нажатии. Логика масок — в
 * usePrivacyGuard, подсказки по типу считает ChatView.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import PrivacyMarkupBar from "./PrivacyMarkupBar.vue";

function mountBar(over: Record<string, unknown> = {}) {
  return mount(PrivacyMarkupBar, {
    props: {
      value: "250 000 ₽",
      name: "сумма1",
      chips: ["сумма2"],
      ...over,
    },
  });
}

describe("PrivacyMarkupBar (smoke)", () => {
  it("показывает фрагмент целиком и предложенное имя", () => {
    const wrapper = mountBar();
    expect(wrapper.get(".privacy-bar__value").text()).toBe("250 000 ₽");
    expect(wrapper.text()).toContain("⟦сумма1⟧");
    expect(wrapper.text()).toContain("сумма2");
  });

  it("чип скрывает под своим именем", async () => {
    const wrapper = mountBar();
    const chips = wrapper.findAll(".privacy-bar__chip");
    await chips[1]!.trigger("click");
    expect(wrapper.emitted("apply")?.[0]).toEqual(["сумма2"]);
  });

  it("«Другое» принимает своё имя", async () => {
    const wrapper = mountBar();
    const other = wrapper.findAll(".privacy-bar__chip.is-quiet")[0]!;
    await other.trigger("click");
    const input = wrapper.get(".privacy-bar__input");
    await input.setValue("бабушкин вклад");
    await wrapper.get(".privacy-bar__form").trigger("submit");
    expect(wrapper.emitted("apply")?.[0]).toEqual(["бабушкин вклад"]);
  });

  it("игнор и возврат уходят событиями", async () => {
    const plain = mountBar();
    await plain.findAll(".privacy-bar__chip.is-quiet")[1]!.trigger("click");
    expect(plain.emitted("ignore")).toHaveLength(1);

    const ignored = mountBar({ ignored: true });
    await ignored.findAll(".privacy-bar__chip.is-quiet")[1]!.trigger("click");
    expect(ignored.emitted("restore")).toHaveLength(1);
  });

  it("крестик закрывает полоску", async () => {
    const wrapper = mountBar();
    await wrapper.get(".privacy-bar__close").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
  it("обычное слово: сразу поле имени, без подсказок и игнора", () => {
    const wrapper = mountBar({ value: "кот", name: "", chips: [], word: true });
    expect(wrapper.get(".privacy-bar__value").text()).toBe("кот");
    expect(wrapper.find(".privacy-bar__input").exists()).toBe(true);
    // Предложенного имени нет, «Другое» и игнор не нужны — поле уже открыто.
    expect(wrapper.findAll(".privacy-bar__chip.is-name")).toHaveLength(1);
    expect(wrapper.findAll(".privacy-bar__chip.is-quiet")).toHaveLength(0);
  });

  it("имя из формы слова уходит событием", async () => {
    const wrapper = mountBar({ value: "кот", name: "", word: true });
    await wrapper.get(".privacy-bar__input").setValue("любимец");
    await wrapper.get(".privacy-bar__form").trigger("submit");
    expect(wrapper.emitted("apply")?.[0]).toEqual(["любимец"]);
  });
});
