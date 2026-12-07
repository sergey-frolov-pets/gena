// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { provideChatState, useChatState } from "./useChatState";

interface Probe {
  value: number;
}

describe("useChatState", () => {
  it("отдаёт тот же объект, что предоставил провайдер", () => {
    const state: Probe = { value: 42 };
    let seen: Probe | null = null;

    const Child = defineComponent({
      setup() {
        seen = useChatState<Probe>();
        return () => h("div");
      },
    });
    const Parent = defineComponent({
      setup() {
        provideChatState(state);
        return () => h(Child);
      },
    });

    mount(Parent);
    expect(seen).toBe(state);
  });

  it("падает с понятной ошибкой вне провайдера", () => {
    const Child = defineComponent({
      setup() {
        useChatState<Probe>();
        return () => h("div");
      },
    });

    expect(() => mount(Child)).toThrowError(/нет провайдера/);
  });
});
