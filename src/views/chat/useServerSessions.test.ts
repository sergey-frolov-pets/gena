/**
 * Серверные сессии: окно «＋», выбор подключения, создание и привязка.
 *
 * Проверяем не клиент Gena (у него свой тест), а поведение окна: подсказку без
 * подключений, гашение двойного тапа, откат `busy` при ошибке и то, что после
 * успеха локальный список перечитывается, а диалог открывается.
 */
import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/storage/types";

const listServers = vi.fn();
const listServerSessions = vi.fn();
const createServerSession = vi.fn();
const openServerSession = vi.fn();

vi.mock("@/storage/db", () => ({ listServers: () => listServers() }));
vi.mock("@/lib/server/server-sessions", () => ({
  listServerSessions: (id: string) => listServerSessions(id),
  createServerSession: (a: string, b: string, c: string) => createServerSession(a, b, c),
  openServerSession: (a: string, b: string, c: string) => openServerSession(a, b, c),
}));

const { useServerSessions } = await import("./useServerSessions");

function server(id: string, title = id) {
  return {
    id,
    title,
    url: "https://gena.example",
    modelKey: "",
    model: "",
    deviceId: "",
    createdAt: 0,
  } as never;
}

function session(id: string, over: Partial<Session> = {}): Session {
  return { id, title: id, agentId: "agent-1", pinned: false, createdAt: 0, ...over } as Session;
}

function setup(options: { activeSession?: Session | null; agents?: { id: string }[] } = {}) {
  const activeSession = ref<Session | null | undefined>(
    options.activeSession === undefined ? session("local-1", { agentId: "agent-chat" }) : options.activeSession,
  );
  const agents = ref((options.agents ?? [{ id: "agent-first" }]) as never);
  const loadSessions = vi.fn(async () => {});
  const openSession = vi.fn(async (_id: string) => {});
  const startServerDraft = vi.fn();
  const t = (key: string) => key;

  const api = useServerSessions({
    activeSession: () => activeSession.value,
    agents,
    loadSessions,
    openSession,
    t,
    startServerDraft,
  });

  return { api, activeSession, agents, loadSessions, openSession, startServerDraft };
}

beforeEach(() => {
  listServers.mockReset();
  listServerSessions.mockReset();
  createServerSession.mockReset();
  openServerSession.mockReset();
  listServers.mockResolvedValue([]);
  listServerSessions.mockResolvedValue([]);
});

describe("useServerSessions", () => {
  it("без подключений «＋» показывает подсказку и не открывает окно", async () => {
    const s = setup();
    await s.api.addServerSession();

    expect(s.api.serverNotice.value).toBe("chat.serverSessionNeedServer");
    expect(s.api.serverDialog.value).toBe(false);
    expect(listServerSessions).not.toHaveBeenCalled();
  });

  it("«＋» открывает окно на первом подключении и грузит его сессии", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1"), server("srv2")]);
    listServerSessions.mockResolvedValue([{ id: "r1", title: "Старый" }]);

    await s.api.addServerSession();

    expect(s.api.servers.value).toHaveLength(2);
    expect(s.api.serverChoice.value).toBe("srv1");
    expect(s.api.serverDialog.value).toBe(true);
    expect(s.api.serverSessions.value).toHaveLength(1);
    expect(s.api.serverNotice.value).toBe("");
    expect(s.api.serverDialogBusy.value).toBe(false);
  });

  it("подсказка от прошлого раза не висит над окном", async () => {
    const s = setup();
    s.api.serverNotice.value = "старое";
    listServers.mockResolvedValue([server("srv1")]);
    await s.api.addServerSession();
    expect(s.api.serverNotice.value).toBe("");
  });

  it("смена подключения перечитывает сессии", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1"), server("srv2")]);
    await s.api.addServerSession();

    s.api.serverChoice.value = "srv2";
    listServerSessions.mockResolvedValue([{ id: "r2", title: "Второй" }]);
    await s.api.onServerChoice();

    expect(listServerSessions).toHaveBeenCalledWith("srv2");
    expect(s.api.serverSessions.value[0].id).toBe("r2");
  });

  it("ошибка загрузки списка: текст в окне, busy снят, список пуст", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    listServerSessions.mockRejectedValue(new Error("сервер не найден"));

    await s.api.addServerSession();

    expect(s.api.serverDialogError.value).toBe("сервер не найден");
    expect(s.api.serverDialogBusy.value).toBe(false);
    expect(s.api.serverSessions.value).toEqual([]);
  });

  it("новая сессия: создаёт, перечитывает список, закрывает окно, открывает диалог", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    createServerSession.mockResolvedValue(session("local-new"));

    await s.api.addServerSession();
    await s.api.newServerSession();

    expect(createServerSession).toHaveBeenCalledWith("srv1", "chat.newDialog", "agent-chat");
    expect(s.loadSessions).toHaveBeenCalledTimes(1);
    expect(s.api.serverDialog.value).toBe(false);
    expect(s.openSession).toHaveBeenCalledWith("local-new");
  });

  it("модель новой сессии — из текущего диалога, иначе первая из списка", async () => {
    const s = setup({ activeSession: null });
    listServers.mockResolvedValue([server("srv1")]);
    createServerSession.mockResolvedValue(session("local-new"));

    await s.api.addServerSession();
    await s.api.newServerSession();

    expect(createServerSession).toHaveBeenCalledWith("srv1", "chat.newDialog", "agent-first");
  });

  it("двойной тап по «Создать» даёт одну сессию на сервере", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    let resolve!: (value: Session) => void;
    createServerSession.mockImplementation(
      () => new Promise<Session>((done) => { resolve = done; }),
    );

    await s.api.addServerSession();
    const first = s.api.newServerSession();
    const second = s.api.newServerSession();
    resolve(session("local-new"));
    await Promise.all([first, second]);

    expect(createServerSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка создания: текст в окне, окно открыто, диалог не меняется", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    createServerSession.mockRejectedValue(new Error("нет связи"));

    await s.api.addServerSession();
    await s.api.newServerSession();

    expect(s.api.serverDialogError.value).toBe("нет связи");
    expect(s.api.serverDialog.value).toBe(true);
    expect(s.openSession).not.toHaveBeenCalled();
    expect(s.api.serverDialogBusy.value).toBe(false);
  });

  it("открытие чужой сессии: привязывает и открывает, окно закрыто", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    openServerSession.mockResolvedValue(session("local-copy"));

    await s.api.addServerSession();
    await s.api.openRemoteSession("remote-7");

    expect(openServerSession).toHaveBeenCalledWith("srv1", "remote-7", "agent-chat");
    expect(s.loadSessions).toHaveBeenCalledTimes(1);
    expect(s.openSession).toHaveBeenCalledWith("local-copy");
    expect(s.api.serverDialog.value).toBe(false);
  });

  it("двойной тап по строке списка даёт одну локальную копию", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    let resolve!: (value: Session) => void;
    openServerSession.mockImplementation(
      () => new Promise<Session>((done) => { resolve = done; }),
    );

    await s.api.addServerSession();
    const first = s.api.openRemoteSession("remote-7");
    const second = s.api.openRemoteSession("remote-7");
    resolve(session("local-copy"));
    await Promise.all([first, second]);

    expect(openServerSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка привязки: окно остаётся, ошибка видна, busy снят", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    openServerSession.mockRejectedValue(new Error("сессия удалена"));

    await s.api.addServerSession();
    await s.api.openRemoteSession("remote-7");

    expect(s.api.serverDialogError.value).toBe("сессия удалена");
    expect(s.api.serverDialog.value).toBe(true);
    expect(s.api.serverDialogBusy.value).toBe(false);
  });

  it("ошибка не строкой приводится к тексту", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    createServerSession.mockRejectedValue("строка вместо ошибки");

    await s.api.addServerSession();
    await s.api.newServerSession();

    expect(s.api.serverDialogError.value).toBe("строка вместо ошибки");
  });

  it("«сервер без проекта» — контекст, а не пустая сессия на сервере", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);

    await s.api.chooseServerDialog({ serverId: "srv1", projectId: null });

    expect(s.startServerDraft).toHaveBeenCalledWith("srv1");
    expect(createServerSession).not.toHaveBeenCalled();
    expect(s.openSession).not.toHaveBeenCalled();
  });

  it("серверный проект по-прежнему создаёт диалог сразу", async () => {
    const s = setup();
    listServers.mockResolvedValue([server("srv1")]);
    createServerSession.mockResolvedValue(session("[FILTERED]-new"));

    await s.api.chooseServerDialog({ serverId: "srv1", projectId: "p2" });

    expect(createServerSession).toHaveBeenCalledWith("srv1", "chat.newDialog", "agent-chat");
    expect(s.startServerDraft).not.toHaveBeenCalled();
  });
});
