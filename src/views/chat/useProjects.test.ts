// @vitest-environment jsdom
/**
 * Проекты в шапке: счётчики, переключение, окно создания, удаление и перенос
 * диалога. Модуль вынесен из ChatView — тест держит поведение без IndexedDB.
 */
import { defineComponent, h, ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const projects = [
  { id: "p1", name: "Гена", color: "#111", description: "", context: "" },
  { id: "p2", name: "Озадчник", color: "#222", description: "", context: "" },
];
const allSessions = [
  { id: "s1", projectId: "p1" },
  { id: "s2", projectId: "p1" },
  { id: "s3", projectId: null },
];

const listProjects = vi.fn(async () => projects);
const listSessions = vi.fn(async () => allSessions);
const migrateProjectLinks = vi.fn(async () => undefined);
const createProject = vi.fn(async () => ({ id: "new", name: "Новый" }));
const createServerProject = vi.fn(async () => ({
  id: "srv-new",
  name: "Серверный",
  serverId: "srv1",
  remoteId: "p_1",
}));
const updateProject = vi.fn(async () => undefined);
const removeProject = vi.fn(async () => undefined);
const deleteRemoteProject = vi.fn(async () => true);
const pullServerProjects = vi.fn(async () => 0);
const syncProjectToServer = vi.fn(async () => true);
const projectScope = vi.fn(async () => ({ manage: true }));
const addSessionToProject = vi.fn(async () => undefined);
const removeSessionFromProject = vi.fn(async () => undefined);
const loadSessions = vi.fn(async () => undefined);

vi.mock("@/lib/app/store", async () => {
  const { ref: makeRef } = await import("vue");
  const activeProjectId = makeRef<string | null>(null);
  const activeServerId = makeRef<string | null>(null);
  return {
    activeProjectId,
    activeServerId,
    sessions: makeRef<{ id: string; projectId?: string | null }[]>([]),
    loadSessions: (...args: unknown[]) => loadSessions(...(args as [])),
    setActiveProject: (id: string | null) => {
      activeProjectId.value = id;
      if (id) activeServerId.value = null;
    },
    setActiveServer: (id: string | null) => {
      activeServerId.value = id;
      if (id) activeProjectId.value = null;
    },
  };
});
vi.mock("@/storage/db", () => ({
  listProjects: (...args: unknown[]) => listProjects(...(args as [])),
  listSessions: (...args: unknown[]) => listSessions(...(args as [])),
}));
vi.mock("@/lib/project/projects", () => ({
  addSessionToProject: (...args: unknown[]) => addSessionToProject(...(args as [])),
  countByProject: () => ({ counts: { p1: 2 }, loose: 1 }),
  createProject: (...args: unknown[]) => createProject(...(args as [])),
  createServerProject: (...args: unknown[]) => createServerProject(...(args as [])),
  deleteRemoteProject: (...args: unknown[]) => deleteRemoteProject(...(args as [])),
  migrateProjectLinks: (...args: unknown[]) => migrateProjectLinks(...(args as [])),
  pullServerProjects: (...args: unknown[]) => pullServerProjects(...(args as [])),
  removeProject: (...args: unknown[]) => removeProject(...(args as [])),
  removeSessionFromProject: (...args: unknown[]) => removeSessionFromProject(...(args as [])),
  syncProjectToServer: (...args: unknown[]) => syncProjectToServer(...(args as [])),
  updateProject: (...args: unknown[]) => updateProject(...(args as [])),
}));
vi.mock("@/lib/project/project-scope", () => ({
  projectScope: (...args: unknown[]) => projectScope(...(args as [])),
}));
vi.mock("@/lib/project/empty-project", () => ({
  emptyProjectLabel: (_projects: unknown, session: { projectId?: string | null } | undefined) =>
    session?.projectId === "p1" ? { name: "Гена", color: "#111" } : null,
  emptyContextLabel: (_projects: unknown, _servers: unknown, session: { projectId?: string | null } | undefined) =>
    session?.projectId === "p1"
      ? { project: { name: "Гена", color: "#111" }, server: "" }
      : { project: null, server: "" },
}));
vi.mock("@/lib/app/errors", () => ({ describeError: (error: unknown) => String(error) }));

const store = await import("@/lib/app/store");
const { useProjects } = await import("./useProjects");

function setup(
  activeSession: () => { projectId?: string | null } | undefined = () => undefined,
) {
  const newSession = vi.fn();
  const notice = vi.fn();
  const servers = ref([]) as never;
  const forgetTab = vi.fn();
  const dropQueuedForSession = vi.fn();
  let api!: ReturnType<typeof useProjects>;
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useProjects({
          activeSession: activeSession as never,
          newSession,
          t: ((key: string) => key) as never,
          servers,
          chatProjectId: () => activeSession()?.projectId ?? null,
          chatServerId: () => null,
          forgetTab,
          dropQueuedForSession,
          notice,
        });
        return () => h("div");
      },
    }),
  );
  return { api, newSession, notice, wrapper, forgetTab, dropQueuedForSession };
}

beforeEach(() => {
  for (const fn of [
    listProjects,
    listSessions,
    migrateProjectLinks,
    createProject,
    createServerProject,
    updateProject,
    removeProject,
    deleteRemoteProject,
    pullServerProjects,
    syncProjectToServer,
    projectScope,
    addSessionToProject,
    removeSessionFromProject,
    loadSessions,
  ]) {
    fn.mockClear();
  }
  listProjects.mockImplementation(async () => projects);
  listSessions.mockImplementation(async () => allSessions);
  projectScope.mockResolvedValue({ manage: true });
  createServerProject.mockResolvedValue({
    id: "srv-new",
    name: "Серверный",
    serverId: "srv1",
    remoteId: "p_1",
  });
  deleteRemoteProject.mockResolvedValue(true);
  syncProjectToServer.mockResolvedValue(true);
  pullServerProjects.mockResolvedValue(0);
  store.activeProjectId.value = null;
  store.sessions.value = [];
});

describe("useProjects", () => {
  it("на старте переносит старые привязки и считает диалоги", async () => {
    const { api } = setup();
    await flushPromises();

    expect(migrateProjectLinks).toHaveBeenCalled();
    expect(api.headerProjects.value.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(api.headerCounts.value).toEqual({ p1: 2 });
    expect(api.headerLoose.value).toBe(1);
  });

  it("удалённый активный проект сбрасывается при подготовке", async () => {
    store.activeProjectId.value = "gone";
    setup();
    await flushPromises();

    expect(store.activeProjectId.value).toBeNull();
  });

  it("живой активный проект остаётся", async () => {
    store.activeProjectId.value = "p1";
    setup();
    await flushPromises();

    expect(store.activeProjectId.value).toBe("p1");
  });

  it("выбор того же проекта ничего не делает", async () => {
    store.activeProjectId.value = "p1";
    const { api, newSession } = setup();
    api.selectProject("p1");

    expect(newSession).not.toHaveBeenCalled();
  });

  it("выбор другого проекта открывает новый диалог", async () => {
    const { api, newSession } = setup(() => ({ projectId: "p1" }));
    api.selectProject("p2");

    expect(store.activeProjectId.value).toBe("p2");
    expect(newSession).toHaveBeenCalled();
  });

  it("«Без проекта» снимает серверный черновик", () => {
    store.activeServerId.value = "srv1";
    const { api } = setup();
    api.selectProject(null);

    expect(store.activeProjectId.value).toBeNull();
    expect(store.activeServerId.value).toBeNull();
  });

  it("выбор проекта снимает серверный черновик", () => {
    store.activeServerId.value = "srv1";
    const { api } = setup();
    api.selectProject("p1");

    expect(store.activeProjectId.value).toBe("p1");
    expect(store.activeServerId.value).toBeNull();
  });

  it("диалог уже из целевого проекта — остаёмся на месте", async () => {
    const { api, newSession } = setup(() => ({ projectId: "p2" }));
    api.selectProject("p2");

    expect(newSession).not.toHaveBeenCalled();
  });

  it("новый проект создаётся, правится и становится активным", async () => {
    const { api, newSession } = setup();
    await flushPromises();
    api.openProjectCreate();
    expect(api.projectModalOpen.value).toBe(true);

    await api.saveProject({
      name: "Новый",
      color: "#000",
      description: "",
      context: "",
      backlog: "",
      injectSummary: false,
      injectBacklog: false,
    });

    expect(createProject).toHaveBeenCalledWith("Новый");
    expect(createServerProject).not.toHaveBeenCalled();
    expect(updateProject).toHaveBeenCalled();
    expect(store.activeProjectId.value).toBe("new");
    expect(newSession).toHaveBeenCalled();
    expect(api.projectModalOpen.value).toBe(false);
    expect(api.projectEditing.value).toBeNull();
  });

  it("новый проект на сервере создаётся через createServerProject", async () => {
    const { api, newSession } = setup();
    await flushPromises();
    api.openProjectCreate();

    await api.saveProject({
      name: "Серверный",
      color: "#000",
      description: "",
      context: "",
      backlog: "",
      injectSummary: false,
      injectBacklog: false,
      serverId: "srv1",
    });

    expect(createServerProject).toHaveBeenCalledWith("srv1", "Серверный");
    expect(createProject).not.toHaveBeenCalled();
    expect(store.activeProjectId.value).toBe("srv-new");
    expect(newSession).toHaveBeenCalled();
  });

  it("правка существующего проекта не меняет активный", async () => {
    const { api, newSession } = setup();
    await flushPromises();
    api.openProjectEditById("p2");
    expect(api.projectEditing.value?.id).toBe("p2");

    await api.saveProject({
      name: "Озадчник",
      color: "#222",
      description: "",
      context: "",
      backlog: "",
      injectSummary: true,
      injectBacklog: false,
    });

    expect(createProject).not.toHaveBeenCalled();
    expect(updateProject).toHaveBeenCalledWith("p2", expect.anything());
    expect(syncProjectToServer).not.toHaveBeenCalled();
    expect(store.activeProjectId.value).toBeNull();
    expect(newSession).not.toHaveBeenCalled();
  });

  it("правка серверного проекта зеркалит имя на сервер", async () => {
    const remote = {
      id: "p-remote",
      name: "Облако",
      serverId: "srv1",
      remoteId: "pr_1",
      color: "",
      description: "",
      context: "",
    };
    listProjects.mockResolvedValue([...projects, remote]);
    const { api } = setup();
    await flushPromises();
    api.openProjectEditById("p-remote");

    await api.saveProject({
      name: "Облако 2",
      color: "",
      description: "",
      context: "",
      backlog: "",
      injectSummary: false,
      injectBacklog: false,
    });

    expect(updateProject).toHaveBeenCalledWith("p-remote", expect.anything());
    expect(syncProjectToServer).toHaveBeenCalledWith("p-remote");
  });

  it("правка без активного проекта открывает создание", () => {
    const { api } = setup();
    api.openProjectEdit();

    expect(api.projectEditing.value).toBeNull();
    expect(api.projectModalOpen.value).toBe(true);
  });

  it("удаление спрашивает подтверждение и снимает активный проект", async () => {
    store.activeProjectId.value = "p1";
    const { api, newSession } = setup();
    await flushPromises();

    api.askProjectDelete("p1");
    expect(api.projectModalOpen.value).toBe(false);
    expect(api.confirmProjectDelete.value?.id).toBe("p1");

    await api.confirmProjectRemoval();

    expect(deleteRemoteProject).not.toHaveBeenCalled();
    expect(removeProject).toHaveBeenCalledWith("p1", { withSessions: false });
    expect(store.activeProjectId.value).toBeNull();
    expect(newSession).toHaveBeenCalled();
    expect(api.confirmProjectDelete.value).toBeNull();
  });

  it("удаление серверного проекта сначала убирает его на сервере", async () => {
    const remote = {
      id: "p-remote",
      name: "Облако",
      color: "",
      description: "",
      context: "",
      serverId: "srv1",
      remoteId: "pr_1",
    };
    listProjects.mockResolvedValue([...projects, remote]);
    const { api } = setup();
    await flushPromises();

    api.askProjectDelete("p-remote");
    await api.confirmProjectRemoval();

    expect(deleteRemoteProject).toHaveBeenCalledWith(expect.objectContaining({ id: "p-remote" }));
    expect(removeProject).toHaveBeenCalledWith("p-remote", { withSessions: false });
    expect(deleteRemoteProject.mock.invocationCallOrder[0]).toBeLessThan(
      removeProject.mock.invocationCallOrder[0],
    );
  });

  it("перенос диалога: сначала привязка, потом снятие прежней", async () => {
    store.sessions.value = [{ id: "s1", projectId: "p1" }] as never;
    const { api } = setup();
    await api.moveDialogToProject({ sessionId: "s1", projectId: "p2" });

    expect(addSessionToProject).toHaveBeenCalledWith("p2", "s1");
    expect(removeSessionFromProject).toHaveBeenCalledWith("p1", "s1");
    expect(loadSessions).toHaveBeenCalled();
    expect(addSessionToProject.mock.invocationCallOrder[0]).toBeLessThan(
      removeSessionFromProject.mock.invocationCallOrder[0],
    );
  });

  it("перенос в тот же проект ничего не делает", async () => {
    store.sessions.value = [{ id: "s1", projectId: "p1" }] as never;
    const { api } = setup();
    await api.moveDialogToProject({ sessionId: "s1", projectId: "p1" });

    expect(addSessionToProject).not.toHaveBeenCalled();
  });

  it("подпись пустого диалога берётся из проекта", async () => {
    const { api } = setup(() => ({ projectId: "p1" }));
    await flushPromises();

    expect(api.emptyContext.value).toEqual({ project: { name: "Гена", color: "#111" }, server: "" });
  });
});
