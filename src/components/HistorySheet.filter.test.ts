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

/**
 * Фильтр по серверу: выбор сервера оставляет в истории только его диалоги,
 * «Устройство» — только локальные. Проект на сервере поднимает и фильтр сервера.
 */
const serverProjects = [
  ...projects,
  { id: "p3", name: "Серверный", createdAt: 1, updatedAt: 9, sessionIds: [], serverId: "srv1" },
] as Project[];

const servers = [
  { id: "srv1", name: "Офис" },
  { id: "srv2", name: "Дом" },
];

const serverSessions = [
  { id: "s1", title: "Локальный", projectId: null, agentId: "a1", updatedAt: 4 },
  { id: "s2", title: "На офисе", projectId: null, agentId: "a1", serverId: "r2", serverRef: "srv1", updatedAt: 3 },
  { id: "s3", title: "На доме", projectId: null, agentId: "a1", serverId: "r3", serverRef: "srv2", updatedAt: 2 },
  { id: "s4", title: "Офисный проект", projectId: "p3", agentId: "a1", serverId: "r4", serverRef: "srv1", updatedAt: 1 },
] as unknown as Session[];

function mountServerSheet(overrides: Record<string, unknown> = {}) {
  return mountSheet({
    sessions: serverSessions,
    servers,
    projects: serverProjects,
    ...overrides,
  });
}

function chipByText(wrapper: ReturnType<typeof mountSheet>, text: string) {
  const chip = wrapper
    .findAll(".chat-panel__filter-chip")
    .find((item) => item.text() === text);
  if (!chip) throw new Error(`чип «${text}» не найден`);
  return chip;
}

/** Чипы серверов: 0 — «все», 1 — «устройство», дальше — серверы по порядку. */
function serverChipAt(wrapper: ReturnType<typeof mountSheet>, index: number) {
  return wrapper.findAll(".chat-panel__filter-chips--servers .chat-panel__filter-chip")[index];
}

describe("HistorySheet: фильтр по серверу", () => {
  it("по умолчанию видны диалоги всех серверов и устройства", () => {
    expect(titles(mountServerSheet())).toHaveLength(4);
  });

  it("выбор сервера оставляет только его диалоги", async () => {
    const wrapper = mountServerSheet();
    await chipByText(wrapper, "Офис").trigger("click");
    expect(titles(wrapper)).toEqual(["На офисе", "Офисный проект"]);
  });

  it("«Устройство» оставляет только локальные диалоги", async () => {
    const wrapper = mountServerSheet();
    await serverChipAt(wrapper, 1).trigger("click");
    expect(titles(wrapper)).toEqual(["Локальный"]);
  });

  it("серверный проект в шапке поднимает фильтр своего сервера", () => {
    const wrapper = mountServerSheet({ activeProjectId: "p3" });
    expect(titles(wrapper)).toEqual(["Офисный проект"]);
    const active = wrapper.findAll(".chat-panel__filter-chip").filter((item) => item.classes("is-on"));
    expect(active.map((item) => item.text())).toContain("Офис");
  });

  it("смена серверного проекта на локальный снимает фильтр сервера", async () => {
    const wrapper = mountServerSheet({ activeProjectId: "p3" });
    await wrapper.setProps({ activeProjectId: "p1" });
    // Фильтр проекта p1 в этих данных пуст, но фильтр сервера уже снят:
    // «Все проекты» возвращает диалоги всех серверов, а не только «Офиса».
    await wrapper.find(".chat-panel__filter-chips--projects .chat-panel__filter-chip").trigger("click");
    expect(titles(wrapper)).toHaveLength(4);
  });
});

describe("HistorySheet: строка истории", () => {
  it("проект и агент стоят в одной строке метаданных, но разными стилями", () => {
    const wrapper = mountServerSheet({ activeProjectId: "p3" });
    const meta = wrapper.find(".chat-panel__session-meta");
    expect(meta.exists()).toBe(true);
    expect(meta.find(".chat-panel__row-project").exists()).toBe(true);
    expect(meta.find(".chat-panel__session-agent").exists()).toBe(true);
    expect(meta.find(".chat-panel__session-server").exists()).toBe(true);
  });
});

describe("HistorySheet: значок сервера", () => {
  it("у серверного диалога значок есть, имя сервера — в title", () => {
    const wrapper = mountServerSheet();
    const badge = wrapper
      .findAll(".chat-panel__session-server")
      .find((node) => (node.attributes("title") ?? "").includes("Офис"));
    expect(badge).toBeTruthy();
    expect(badge!.attributes("aria-label")).toContain("Офис");
    expect(badge!.text()).toBe("⇅");
  });

  it("у локального диалога значка сервера нет", () => {
    const wrapper = mountSheet();
    expect(wrapper.find(".chat-panel__session-server").exists()).toBe(false);
  });
});
