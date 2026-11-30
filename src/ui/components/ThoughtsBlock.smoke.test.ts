// @vitest-environment jsdom
/**
 * Smoke-тест блока размышлений: заголовок, счётчик, раскрытие и события.
 * Блок один для завершённого хода и живого ответа — тест держит этот контракт.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ThoughtsBlock from "./ThoughtsBlock.vue";

function factory(overrides: Record<string, unknown> = {}) {
  return mount(ThoughtsBlock, {
    props: {
      text: "думаю над ответом",
      count: 3,
      expanded: false,
      label: "Размышления",
      ...overrides,
    },
  });
}

describe("ThoughtsBlock (smoke)", () => {
  it("показывает подпись, счётчик и текст мысли", () => {
    const wrapper = factory();
    expect(wrapper.text()).toContain("Размышления");
    expect(wrapper.find(".chat-panel__thought-count").text()).toBe("3");
    expect(wrapper.find(".chat-panel__thought-inner").text()).toBe("думаю над ответом");
  });

  it("раскрытый блок получает класс is-open и aria-expanded", () => {
    const wrapper = factory({ expanded: true });
    expect(wrapper.find(".chat-panel__thought").classes()).toContain("is-open");
    expect(wrapper.find(".chat-panel__thought-toggle").attributes("aria-expanded")).toBe("true");
  });

  it("клик по заголовку просит переключение, без аргументов", async () => {
    const wrapper = factory();
    await wrapper.find(".chat-panel__thought-toggle").trigger("click");
    expect(wrapper.emitted("toggle")).toHaveLength(1);
    expect(wrapper.emitted("toggle")?.[0]).toEqual([]);
  });

  it("клик по тексту отдаёт событие tap с мышью", async () => {
    const wrapper = factory({ expanded: true });
    await wrapper.find(".chat-panel__thought-inner").trigger("click");
    const tap = wrapper.emitted("tap");
    expect(tap).toHaveLength(1);
    expect(tap?.[0]?.[0]).toBeInstanceOf(MouseEvent);
  });
});
