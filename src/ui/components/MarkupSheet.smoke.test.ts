// @vitest-environment jsdom
/**
 * Smoke-тест листа «Разметка»: строки кандидатов и их действия.
 *
 * Лист не считает кандидатов сам, поэтому проверяем ровно связку: что видно
 * и какое событие уходит при нажатии. Логика масок живёт в usePrivacyGuard.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import MarkupSheet from "./MarkupSheet.vue";
import type { Candidate } from "@/domain/privacy/candidates";

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    key: "phone:79990000000",
    value: "+7 999 000-00-00",
    name: "телефон1",
    type: "phone",
    start: 0,
    end: 17,
    count: 2,
    ignored: false,
    ...over,
  };
}

describe("MarkupSheet (smoke)", () => {
  it("закрытый лист ничего не рендерит", () => {
    const wrapper = mount(MarkupSheet, { props: { open: false, items: [candidate()] } });
    expect(wrapper.find(".markup-sheet").exists()).toBe(false);
  });

  it("показывает имя, значение и число вхождений", () => {
    const wrapper = mount(MarkupSheet, { props: { open: true, items: [candidate()] } });
    expect(wrapper.text()).toContain("телефон1");
    expect(wrapper.text()).toContain("+7 999 000-00-00");
    expect(wrapper.text()).toContain("2");
  });

  it("«Скрыть» и «Игнорировать» уходят со своей строкой", async () => {
    const item = candidate();
    const wrapper = mount(MarkupSheet, { props: { open: true, items: [item] } });
    const hide = wrapper.findAll(".markup-sheet__row button").at(0)!;
    const ignore = wrapper.findAll(".markup-sheet__row button").at(1)!;
    await hide.trigger("click");
    await ignore.trigger("click");
    expect(wrapper.emitted("hide")?.[0]).toEqual([item]);
    expect(wrapper.emitted("ignore")?.[0]).toEqual([item]);
  });

  it("игнорированная строка предлагает «Вернуть»", async () => {
    const item = candidate({ ignored: true });
    const wrapper = mount(MarkupSheet, { props: { open: true, items: [item] } });
    const buttons = wrapper.findAll(".markup-sheet__row button");
    expect(buttons).toHaveLength(1);
    await buttons[0]!.trigger("click");
    expect(wrapper.emitted("restore")?.[0]).toEqual([item]);
  });

  it("пустой список объясняет, что делать", () => {
    const wrapper = mount(MarkupSheet, { props: { open: true, items: [] } });
    expect(wrapper.find(".markup-sheet__empty").exists()).toBe(true);
    expect(wrapper.find(".markup-sheet__foot button").exists()).toBe(true);
  });

  it("подвал зовёт ручное выделение", async () => {
    const wrapper = mount(MarkupSheet, { props: { open: true, items: [] } });
    await wrapper.get(".markup-sheet__foot button").trigger("click");
    expect(wrapper.emitted("addManual")).toHaveLength(1);
  });
});
