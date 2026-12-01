// @vitest-environment jsdom
/**
 * Переключатель проектов в шапке.
 *
 * Кнопка «Серверная сессия» убрана: серверный диалог создаётся выбором
 * серверного проекта или строки «Сервер без проекта» в этом же меню.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ProjectSwitcher from "./ProjectSwitcher.vue";
import type { Project } from "@/domain/session";

const projects = [
  { id: "p1", name: "Работа", createdAt: 1, updatedAt: 5, sessionIds: [] },
  {
    id: "p2",
    name: "Серверный",
    createdAt: 1,
    updatedAt: 7,
    sessionIds: [],
    serverId: "srv1",
  },
] as Project[];

const servers = [{ id: "srv1", name: "Gena Cloud" }];

function mountSwitcher(overrides: Record<string, unknown> = {}) {
  return mount(ProjectSwitcher, {
    props: {
      projects,
      activeId: null,
      counts: {},
      looseCount: 0,
      ...overrides,
    },
  });
}

describe("ProjectSwitcher: серверные диалоги", () => {
  it("без подключений строк «сервер без проекта» нет", async () => {
    const wrapper = mountSwitcher();
    await wrapper.find(".psw__chip").trigger("click");
    expect(wrapper.text()).not.toContain("Сервер без проекта");
  });

  it("с подключением появляется строка «сервер без проекта» и отдаёт server", async () => {
    const wrapper = mountSwitcher({ servers });
    await wrapper.find(".psw__chip").trigger("click");

    // Подпись строки — из словаря, поэтому ищем по имени сервера справа.
    const row = wrapper
      .findAll(".psw__row")
      .find((item) => item.find(".psw__count").text() === "Gena Cloud");
    expect(row).toBeTruthy();
    expect(row!.find(".psw__row-name").text().length).toBeGreaterThan(0);

    await row!.trigger("click");
    expect(wrapper.emitted("server")?.[0]?.[0]).toEqual({
      serverId: "srv1",
      projectId: null,
    });
  });

  it("серверный проект помечен в списке", async () => {
    const wrapper = mountSwitcher({ servers });
    await wrapper.find(".psw__chip").trigger("click");

    const serverRow = wrapper
      .findAll(".psw__row")
      .find((item) => item.text().includes("Серверный"));
    expect(serverRow!.find(".psw__server").exists()).toBe(true);
    // Не просто стрелка: видно, на каком сервере живёт проект.
    expect(serverRow!.find(".psw__server").text()).toContain("Gena Cloud");

    const localRow = wrapper
      .findAll(".psw__row")
      .find((item) => item.text().includes("Работа"));
    expect(localRow!.find(".psw__server").exists()).toBe(false);
  });
});
