// @vitest-environment jsdom
/**
 * Smoke-тест листа «Диалог на сервере»: он открывается, показывает список,
 * а действия уходят событиями. Перенос из ChatView не должен разойтись с шаблоном.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ServerSheet from "./ServerSheet.vue";

const servers = [
  { id: "s1", name: "Домашний", url: "https://a.example", sealedToken: "", createdAt: 0, updatedAt: 0 },
  { id: "s2", name: "Рабочий", url: "https://b.example", sealedToken: "", createdAt: 0, updatedAt: 0 },
];

const sessions = [
  { id: "r1", title: "Первый", createdAt: 1, updatedAt: 1, messageCount: 4 },
  { id: "r2", title: "Второй", createdAt: 2, updatedAt: 2 },
];

function mountSheet(overrides: Record<string, unknown> = {}) {
  return mount(ServerSheet, {
    props: {
      open: true,
      servers,
      choice: "s1",
      busy: false,
      error: "",
      sessions,
      ...overrides,
    },
  });
}

describe("ServerSheet (smoke)", () => {
  it("закрытый лист ничего не рендерит", () => {
    expect(mountSheet({ open: false }).find(".server-sheet").exists()).toBe(false);
  });

  it("показывает список сессий и счётчик сообщений", () => {
    const items = mountSheet().get(".server-sheet__list").findAll("button");
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain("Первый");
    expect(items[0].text()).toContain("4");
    expect(items[1].text()).toContain("0"); // без messageCount — ноль
  });

  it("выбор подключения виден только при двух и более серверах", () => {
    expect(mountSheet().find("select").exists()).toBe(true);
    expect(mountSheet({ servers: [servers[0]] }).find("select").exists()).toBe(false);
  });

  it("клик по сессии открывает её, крестик закрывает лист", async () => {
    const wrapper = mountSheet();
    await wrapper.findAll(".server-sheet__list button")[1].trigger("click");
    expect(wrapper.emitted("openSession")).toEqual([["r2"]]);

    await wrapper.get(".server-sheet__close").trigger("click");
    await wrapper.get(".server-sheet__backdrop").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(2);
  });

  it("ошибка загрузки показывается, пока список пуст", () => {
    const wrapper = mountSheet({ error: "нет сети", sessions: [] });
    expect(wrapper.get(".error").text()).toBe("нет сети");
    expect(wrapper.find(".server-sheet__list").exists()).toBe(false);
  });
});
