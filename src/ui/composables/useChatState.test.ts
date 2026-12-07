// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { computed, defineComponent, h, nextTick, ref, type Ref } from "vue";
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

  it("контракт принимает и ref, и computed, чтение остаётся реактивным", async () => {
    // Обе формы живут в одном провайдере: часть значений ChatView — обычные
    // ref, часть — computed. Контракт описывает только чтение (`ReadonlyRef`),
    // иначе `satisfies ChatComposerState` падает на первом же ref.
    type ReadonlyRef<T> = Readonly<Ref<T>>;
    interface Mixed {
      fromRef: ReadonlyRef<number>;
      fromComputed: ReadonlyRef<number>;
    }

    const n = ref(1);
    const state: Mixed = { fromRef: n, fromComputed: computed(() => n.value * 10) };
    const seen: string[] = [];

    const Child = defineComponent({
      setup() {
        const s = useChatState<Mixed>();
        return () => {
          seen.push(s.fromRef.value + "/" + s.fromComputed.value);
          return h("div");
        };
      },
    });
    const Parent = defineComponent({
      setup() {
        provideChatState(state);
        return () => h(Child);
      },
    });

    mount(Parent);
    expect(seen.at(-1)).toBe("1/10");

    n.value = 2;
    await nextTick();
    expect(seen.at(-1)).toBe("2/20");
  });
});
