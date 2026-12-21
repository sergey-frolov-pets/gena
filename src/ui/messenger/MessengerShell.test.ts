// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { sessions, sessionsLoaded } from "@/lib/app/store";
import MessengerShell from "./MessengerShell.vue";

describe("MessengerShell", () => {
  it("на старте показывает последние и места, без повторного дома", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mount(MessengerShell);
    await wrapper.vm.$nextTick();
    expect(wrapper.get(".messenger__path").text()).toBe("Recent");
    expect(wrapper.find(".messenger__back").exists()).toBe(false);
    expect(wrapper.text()).toContain("This device");
    expect(wrapper.text()).not.toContain("Home");
  });

  it("после выбора места показывает крошку и стрелку назад", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mount(MessengerShell);
    await wrapper.vm.$nextTick();
    const place = wrapper.findAll(".messenger__row").find((row) => row.text().includes("This device"));
    expect(place).toBeTruthy();
    await place!.trigger("click");
    expect(wrapper.get(".messenger__path").text()).toBe("This device");
    expect(wrapper.find(".messenger__back").exists()).toBe(true);
    await wrapper.get(".messenger__back").trigger("click");
    expect(wrapper.get(".messenger__path").text()).toBe("Recent");
  });
});
