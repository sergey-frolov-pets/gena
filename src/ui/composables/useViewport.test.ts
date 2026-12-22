// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mount, type VueWrapper } from "@vue/test-utils";
import { useViewport } from "./useViewport";

const mounted: VueWrapper[] = [];

function stubViewport(height: number, offsetTop = 0): { height: number; offsetTop: number } {
  const viewport = {
    height,
    offsetTop,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: viewport,
  });
  return viewport;
}

function mountViewport(onSync = vi.fn()) {
  const wrapper = mount(
    defineComponent({
      setup() {
        const viewport = useViewport({ onSync });
        return () => h("div", String(viewport.keyboardBottom.value));
      },
    }),
  );
  mounted.push(wrapper);
  return { wrapper, onSync };
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  document.documentElement.style.removeProperty("--app-vvh");
  vi.unstubAllGlobals();
});

describe("useViewport", () => {
  it("пачка событий клавиатуры пересчитывает высоту один раз за кадр", async () => {
    stubViewport(800);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);

    const { wrapper, onSync } = mountViewport();
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue("--app-vvh")).toBe("800px");

    const viewport = window.visualViewport as unknown as {
      height: number;
      addEventListener: ReturnType<typeof vi.fn>;
    };
    viewport.height = 480;
    const onResize = viewport.addEventListener.mock.calls.find((call) => call[0] === "resize")?.[1] as () => void;
    onResize();
    onResize();
    onResize();
    expect(frames).toHaveLength(1);
    expect(onSync).toHaveBeenCalledTimes(1);

    frames[0]?.(0);
    await wrapper.vm.$nextTick();
    expect(onSync).toHaveBeenCalledTimes(2);
    expect(document.documentElement.style.getPropertyValue("--app-vvh")).toBe("480px");
    expect(wrapper.text()).toBe("480");
  });

  it("повтор с той же высотой не трогает ленту снова", () => {
    stubViewport(640);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);

    const { onSync } = mountViewport();
    const viewport = window.visualViewport as unknown as {
      addEventListener: ReturnType<typeof vi.fn>;
    };
    const onScroll = viewport.addEventListener.mock.calls.find((call) => call[0] === "scroll")?.[1] as () => void;

    onScroll();
    frames[0]?.(0);
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue("--app-vvh")).toBe("640px");
  });
});
