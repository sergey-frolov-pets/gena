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
  it("статус ответа стоит во второй строке рядом с составом", () => {
    const wrapper = mount(MessengerRow, { props: { ...rowProps, status: "No reply" } });
    const second = wrapper.get(".messenger-row__preview");
    expect(second.get(".messenger-row__detail").text()).toBe("Это устройство");
    expect(second.get(".messenger-row__status").text()).toBe("· No reply");
    wrapper.unmount();
  });

  it("пункт «Выбрать» в меню строки сообщает о выборе", async () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const wrapper = mount(MessengerRow, { props: rowProps });
    await wrapper.get(".messenger-row__more").trigger("click");
    const select = wrapper.findAll("[role=menuitem]").find((item) => item.text() === "Select");
    await select!.trigger("click");
    expect(wrapper.emitted("select")).toHaveLength(1);
    expect(wrapper.find(".messenger-row__actions").exists()).toBe(false);
    wrapper.unmount();
  });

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

  it("кружок проекта стоит после значка, значок мигает пока идёт ответ", () => {
    const wrapper = mount(MessengerRow, {
      props: { ...rowProps, projectColor: "#2f9e6e", projectName: "Склад", busy: true },
    });
    const title = wrapper.get(".messenger-row__title");
    expect(title.element.firstElementChild?.classList.contains("messenger-row__project")).toBe(true);
    expect(title.get(".messenger-row__project").attributes("style")).toContain("rgb(47, 158, 110)");
    expect(title.get(".messenger-row__name").text()).toBe("Смета");
    expect(wrapper.get(".messenger-row__mark").classes()).toContain("is-busy");
    expect(wrapper.get(".messenger-row__main").attributes("aria-label")).toContain("Склад");
    expect(wrapper.get(".messenger-row__main").attributes("aria-label")).toContain("Replying");
    wrapper.unmount();
  });

  it("значок закрепления виден только у закреплённого чата, стоит слева от времени и снимает закрепление", async () => {
    const plain = mount(MessengerRow, { props: rowProps });
    expect(plain.find(".messenger-row__pin").exists()).toBe(false);
    plain.unmount();
    const wrapper = mount(MessengerRow, { props: { ...rowProps, pinned: true } });
    const pin = wrapper.get(".messenger-row__pin");
    const time = wrapper.get(".messenger-row__time");
    expect(pin.element.nextElementSibling).toBe(time.element);
    expect(pin.attributes("aria-label")).toBe("Unpin");
    await pin.trigger("click");
    expect(wrapper.emitted("favorite")).toHaveLength(1);
    wrapper.unmount();
  });

  it("строка без ответа и строка с новым ответом получают разный фон", () => {
    const unanswered = mount(MessengerRow, { props: { ...rowProps, reply: "unanswered", status: "No reply" } });
    const unread = mount(MessengerRow, { props: { ...rowProps, reply: "unread", status: "New reply" } });
    expect(unanswered.get(".messenger-row").classes()).toContain("is-unanswered");
    expect(unread.get(".messenger-row").classes()).toContain("is-unread");
    unanswered.unmount();
    unread.unmount();
  });

  it("без проекта кружка нет и значок не мигает", () => {
    const wrapper = mount(MessengerRow, { props: rowProps });
    expect(wrapper.find(".messenger-row__project").exists()).toBe(false);
    expect(wrapper.get(".messenger-row__mark").classes()).not.toContain("is-busy");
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
