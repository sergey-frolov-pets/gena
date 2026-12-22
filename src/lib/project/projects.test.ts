/**
 * Состав проекта: канон `session.projectId`, `project.sessionIds` — производное.
 * Проверяем создание сессии в проекте, перенос, открепление и миграцию старых
 * записей, где сессии лежали только в `sessionIds`.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  addSessionToProject,
  countByProject,
  createProject,
  migrateProjectLinks,
  projectByRemoteId,
  projectSessions,
  removeProject,
  removeSessionFromProject,
  setProjectSessions,
  syncProjectSessionIds,
  updateProject,
} from "@/lib/project/projects";
import { activeProjectId, createSession, setActiveProject } from "@/lib/app/store";
import {
  closeDb,
  listMessages,
  listProjects,
  listRooms,
  listSessions,
  putMessage,
  putProject,
  putRoom,
  putSession,
} from "@/storage/db";

describe("projects: состав и канон projectId", () => {
  beforeEach(async () => {
    await closeDb();
    setActiveProject(null);
  });

  it("сессия, созданная в проекте, попадает в его состав", async () => {
    const project = await createProject("Первый");
    const session = await createSession("agent-p1", "В проекте", project.id);

    const stored = await listSessions();
    expect(stored.find((item) => item.id === session.id)?.projectId).toBe(project.id);

    const projects = await listProjects();
    expect(projects.find((item) => item.id === project.id)?.sessionIds).toEqual([session.id]);
    expect(projectSessions(projects[0], stored).map((item) => item.id)).toEqual([session.id]);
  });

  it("projectByRemoteId находит проект по паре сервер+id и не путает серверы", async () => {
    const first = await createProject("На первом");
    await putProject({ ...first, serverId: "srv1", remoteId: "pr_9" });
    const second = await createProject("На втором");
    await putProject({ ...second, serverId: "srv2", remoteId: "pr_9" });

    expect((await projectByRemoteId("srv1", "pr_9"))?.id).toBe(first.id);
    expect((await projectByRemoteId("srv2", "pr_9"))?.id).toBe(second.id);
    expect(await projectByRemoteId("srv3", "pr_9")).toBeUndefined();
  });

  it("updateProject правит цвет, описание, контекст и галочки подстановки", async () => {
    const project = await createProject("  Дизайн   системы ");
    expect(project.name).toBe("Дизайн системы");

    const edited = await updateProject(project.id, {
      name: "Дизайн и код",
      color: "#2f9e6e",
      description: "  общий UI  ",
      context: "  Термины: лента, вкладка  ",
      injectSummary: true,
      injectBacklog: true,
    });
    expect(edited.name).toBe("Дизайн и код");
    expect(edited.color).toBe("#2f9e6e");
    expect(edited.description).toBe("общий UI");
    expect(edited.context).toBe("Термины: лента, вкладка");
    expect(edited.injectSummary).toBe(true);
    expect(edited.injectBacklog).toBe(true);

    const cleared = await updateProject(project.id, {
      color: "  ",
      description: "",
      context: "",
      injectSummary: false,
      injectBacklog: false,
    });
    expect(cleared.color).toBeUndefined();
    expect(cleared.description).toBeUndefined();
    expect(cleared.context).toBeUndefined();
    expect(cleared.injectSummary).toBeUndefined();
    expect(cleared.injectBacklog).toBeUndefined();
  });

  it("updateProject не падает на отсутствующем проекте", async () => {
    await expect(updateProject("нет-такого", { name: "X" })).rejects.toThrow("проект не найден");
  });

  it("активный проект запоминается и сбрасывается", () => {
    setActiveProject("proj-x");
    expect(activeProjectId.value).toBe("proj-x");
    setActiveProject(null);
    expect(activeProjectId.value).toBeNull();
  });

  it("перенос в проект и обратно правит привязку сессии", async () => {
    const first = await createProject("Первый");
    const second = await createProject("Второй");
    const session = await createSession("agent-p2", "Диалог", first.id);

    await addSessionToProject(second.id, session.id);
    await removeSessionFromProject(first.id, session.id);

    const stored = (await listSessions()).find((item) => item.id === session.id);
    expect(stored?.projectId).toBe(second.id);
    const projects = await listProjects();
    expect(projects.find((item) => item.id === first.id)?.sessionIds).toEqual([]);
    expect(projects.find((item) => item.id === second.id)?.sessionIds).toEqual([session.id]);
  });

  it("открытая сессия вне списка открепляется, даже если sessionIds разошёлся", async () => {
    const project = await createProject("Третий");
    const a = await createSession("agent-p3", "А", project.id);
    const b = await createSession("agent-p4", "Б", project.id);
    // Имитация рассинхрона: в проекте записан только «А», а «Б» уже привязана.
    const stored = (await listProjects()).find((item) => item.id === project.id)!;
    await putProject({ ...stored, sessionIds: [a.id] });

    await setProjectSessions(project.id, [a.id]);

    const sessions = await listSessions();
    expect(sessions.find((item) => item.id === a.id)?.projectId).toBe(project.id);
    expect(sessions.find((item) => item.id === b.id)?.projectId).toBeUndefined();
  });

  it("удаление проекта оставляет диалоги без проекта", async () => {
    const project = await createProject("Четвёртый");
    const session = await createSession("agent-p5", "Останется", project.id);

    await removeProject(project.id);

    const stored = (await listSessions()).find((item) => item.id === session.id);
    expect(stored?.projectId).toBeUndefined();
    expect((await listProjects()).some((item) => item.id === project.id)).toBe(false);
  });

  it("удаление вместе с диалогами убирает их и сообщения, чужие не трогает", async () => {
    const project = await createProject("С диалогами");
    const other = await createProject("Соседний");
    const doomed = await createSession("agent-p6", "Уйдёт", project.id);
    const kept = await createSession("agent-p6", "Останется", other.id);
    await putMessage({
      id: "msg-doomed-1",
      sessionId: doomed.id,
      role: "user",
      content: "привет",
      createdAt: Date.now(),
    });

    const result = await removeProject(project.id, { withSessions: true });

    expect(result.removedSessions).toBe(1);
    const sessions = await listSessions();
    expect(sessions.some((item) => item.id === doomed.id)).toBe(false);
    expect(sessions.some((item) => item.id === kept.id)).toBe(true);
    expect(await listMessages(doomed.id)).toEqual([]);
    expect((await listProjects()).some((item) => item.id === project.id)).toBe(false);
  });

  it("миграция поднимает старые sessionIds в projectId и не портит новый состав", async () => {
    const project = await createProject("Пятый");
    const now = Date.now();
    await putSession({
      id: "sess-legacy-1",
      agentId: "agent-legacy",
      title: "Старый диалог",
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    });
    // Старая запись проекта: состав есть, привязки сессии нет.
    await putProject({ ...project, sessionIds: ["sess-legacy-1"] });

    await migrateProjectLinks();

    const stored = (await listSessions()).find((item) => item.id === "sess-legacy-1");
    expect(stored?.projectId).toBe(project.id);
    const after = (await listProjects()).find((item) => item.id === project.id);
    expect(after?.sessionIds).toEqual(["sess-legacy-1"]);

    // Повторный запуск ничего не меняет.
    await migrateProjectLinks();
    expect((await listProjects()).find((item) => item.id === project.id)?.sessionIds).toEqual([
      "sess-legacy-1",
    ]);
  });

  it("канал, которому назначили проект, остаётся каналом этого проекта", async () => {
    const project = await createProject("Склад");
    const session = await createSession("agent-ch", "Команда");
    await putRoom({
      id: "channel-crew",
      placeId: "local",
      kind: "channel",
      title: "Команда",
      sessionId: session.id,
      createdAt: 1,
      updatedAt: 1,
    });

    await addSessionToProject(project.id, session.id);

    const room = (await listRooms()).find((item) => item.id === "channel-crew");
    expect(room?.kind).toBe("channel");
    expect(room?.projectId).toBe(project.id);
    expect((await listSessions()).find((item) => item.id === session.id)?.projectId).toBe(project.id);

    await removeSessionFromProject(project.id, session.id);
    const cleared = (await listRooms()).find((item) => item.id === "channel-crew");
    expect(cleared?.kind).toBe("channel");
    expect(cleared?.projectId).toBeUndefined();
  });

  it("счётчик диалогов по проектам и без проекта", () => {
    const { counts, loose } = countByProject([
      { projectId: "p1" },
      { projectId: "p1" },
      { projectId: "p2" },
      {},
      { projectId: undefined },
    ]);
    expect(counts).toEqual({ p1: 2, p2: 1 });
    expect(loose).toBe(2);
  });

  it("syncProjectSessionIds пересчитывает производное поле", async () => {
    const project = await createProject("Шестой");
    const session = await createSession("agent-p6", "Диалог");
    // Привязку ставим в обход createSession — как это делает синхронизация.
    const stored = (await listSessions()).find((item) => item.id === session.id)!;
    await putSession({ ...stored, projectId: project.id });

    await syncProjectSessionIds(project.id);

    expect((await listProjects()).find((item) => item.id === project.id)?.sessionIds).toEqual([
      session.id,
    ]);
  });
});
