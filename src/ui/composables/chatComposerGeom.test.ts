// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { provideChatComposerGeom, useChatComposerGeom, type ComposerGeom } from "./chatComposerGeom";

function fakeGeom(): ComposerGeom {
  return { el: null, boxEl: null } as unknown as ComposerGeom;
}

describe("chatComposerGeom", () => {
  it("отдаёт потомку тот же объект геометрии", () => {
    const geom = fakeGeom();
    let seen: ComposerGeom | null = null;

    const Child = defineComponent({
      setup() {
        seen = useChatComposerGeom();
        return () => h("div");
      },
    });
    const Parent = defineComponent({
      setup() {
        provideChatComposerGeom(geom);
        return () => h(Child);
      },
    });

    mount(Parent);
    expect(seen).toBe(geom);
  });

  it("падает с понятной ошибкой вне провайдера", () => {
    const Child = defineComponent({
      setup() {
        useChatComposerGeom();
        return () => h("div");
      },
    });

    expect(() => mount(Child)).toThrowError(/нет провайдера/);
  });
});
