// @vitest-environment jsdom
/**
 * Лист истории: проект, выбранный в шапке, работает и как фильтр списка.
 * Раньше фильтр жил только в чипах листа, и выбор проекта сверху на список
 * не влиял — приходилось фильтровать дважды.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import HistorySheet from "./HistorySheet.vue";
import type { Project, Session } from "@/domain/session";

const projects = [
  { id: "p1", name: "Работа", createdAt: 1, updatedAt: 5, sessionIds: [] },
  { id: "p2", name: "Дача", createdAt: 1, updatedAt: 7, sessionIds: [] },
] as Project[];

const sessions = [
  { id: "s1", title: "Диалог работы", projectId: "p1", agentId: "a1", updatedAt: 3 },
  { id: "s2", title: "Диалог без проекта", projectId: null, agentId: "a1", updatedAt: 2 },
  { id: "s3", title: "Диалог дачи", projectId: "p2", agentId: "a1", updatedAt: 1 },
] as unknown as Session[];

function mountSheet(overrides: Record<string, unknown> = {}) {
  return mount(HistorySheet, {
    props: {
      open: true,
      sessions,
      agents: [{ id: "a1", name: "Агент" }],
      servers: [],
      activeId: null,
      busyIds: new Set<string>(),
      projects,
      activeProjectId: null,
      ...overrides,
    },
  });
}

function titles(wrapper: ReturnType<typeof mountSheet>): string[] {
  return wrapper.findAll(".chat-panel__session-title").map((item) => item.text());
}

describe("HistorySheet: фильтр по проекту из шапки", () => {
  it("без выбранного проекта видно все диалоги", () => {
    expect(titles(mountSheet())).toHaveLength(3);
  });

  it("выбранный в шапке проект фильтрует список", () => {
    const wrapper = mountSheet({ activeProjectId: "p1" });
    expect(titles(wrapper)).toEqual(["Диалог работы"]);
  });

  it("смена проекта в шапке переключает фильтр", async () => {
    const wrapper = mountSheet({ activeProjectId: "p1" });
    await wrapper.setProps({ activeProjectId: "p2" });
    expect(titles(wrapper)).toEqual(["Диалог дачи"]);
  });

  it("«Все проекты» в чипах остаётся ручным выбором", async () => {
    const wrapper = mountSheet({ activeProjectId: "p1" });
    // Первый чип группы проектов — «все проекты» (фильтр не задан).
    const all = wrapper.find(".chat-panel__filter-chips--projects .chat-panel__filter-chip");
    expect(all.exists()).toBe(true);
    await all.trigger("click");
    expect(titles(wrapper)).toHaveLength(3);
  });
});
