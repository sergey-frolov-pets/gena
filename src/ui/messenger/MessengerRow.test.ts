// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import MessengerRow from "./MessengerRow.vue";

const rowProps = {
  kind: "chat" as const,
  title: "Смета",
  preview: "Это устройство",
  time: "10:35",
  pinned: false,
  selecting: false,
  selected: false,
  canDelete: true,
};

function box(top: number, bottom: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom,
    left: 0,
    right: 160,
    width: 160,
    height: bottom - top,
    toJSON() {
      return {};
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("MessengerRow", () => {
  it("меню у нижнего края списка открывается вверх", async () => {
    const host = document.createElement("div");
    host.style.overflow = "auto";
    document.body.appendChild(host);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("messenger-row__actions")) return box(820, 1000);
      if (this === host) return box(100, 800);
      return box(740, 790);
    });
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    const wrapper = mount(MessengerRow, { props: rowProps, attachTo: host });
    await wrapper.get(".messenger-row__more").trigger("click");
    await flushPromises();
    expect(wrapper.get(".messenger-row__actions").classes()).toContain("is-up");
    expect(scroll).toHaveBeenCalled();
    wrapper.unmount();
  });

  it("меню строки с запасом снизу остаётся под строкой", async () => {
    const host = document.createElement("div");
    host.style.overflow = "auto";
    document.body.appendChild(host);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("messenger-row__actions")) return box(200, 380);
      if (this === host) return box(100, 800);
      return box(140, 190);
    });
    const wrapper = mount(MessengerRow, { props: rowProps, attachTo: host });
    await wrapper.get(".messenger-row__more").trigger("click");
    await flushPromises();
    expect(wrapper.get(".messenger-row__actions").classes()).not.toContain("is-up");
    wrapper.unmount();
  });
});
