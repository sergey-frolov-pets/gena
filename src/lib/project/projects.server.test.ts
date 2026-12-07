/**
 * Серверные проекты: создание на сервере, подтягивание списка, удаление удалённой копии.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, listProjects, putServer } from "@/storage/db";
import type { GenaServer } from "@/storage/types";

const clients: Record<
  string,
  {
    createProject: ReturnType<typeof vi.fn>;
    listProjects: ReturnType<typeof vi.fn>;
    removeProject: ReturnType<typeof vi.fn>;
    patchProject: ReturnType<typeof vi.fn>;
  }
> = {};

vi.mock("@/lib/server/gena-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/gena-server")>();
  return {
    ...actual,
    clientFor: async (server: GenaServer) => {
      const client = clients[server.id];
      if (!client) throw new Error(`нет клиента для ${server.id}`);
      return client;
    },
  };
});

const {
  createServerProject,
  deleteRemoteProject,
  projectByRemoteId,
  pullServerProjects,
} = await import("@/lib/project/projects");

function server(id: string, name = id): GenaServer {
  return {
    id,
    name,
    url: `https://${id}.example.com`,
    sealedToken: "enc:v1:test",
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("projects: серверные", () => {
  beforeEach(async () => {
    await closeDb();
    for (const key of Object.keys(clients)) delete clients[key];
  });

  it("createServerProject пишет remoteId и serverId", async () => {
    await putServer(server("srv1", "Облако"));
    clients.srv1 = {
      createProject: vi.fn(async (name: string) => ({
        id: "p_9",
        name,
        createdAt: 10,
        updatedAt: 10,
      })),
      listProjects: vi.fn(async () => []),
      removeProject: vi.fn(async () => ({ ok: true })),
      patchProject: vi.fn(),
    };

    const project = await createServerProject("srv1", "  Дизайн  ");
    expect(project.name).toBe("Дизайн");
    expect(project.serverId).toBe("srv1");
    expect(project.remoteId).toBe("p_9");
    expect(clients.srv1.createProject).toHaveBeenCalledWith("Дизайн");
    expect(await projectByRemoteId("srv1", "p_9")).toMatchObject({ id: project.id });
  });

  it("pullServerProjects добавляет неизвестные и обновляет имя известных", async () => {
    await putServer(server("srv1"));
    const { putProject } = await import("@/storage/db");
    await putProject({
      id: "local-known",
      name: "Старое",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
      serverId: "srv1",
      remoteId: "p_2",
    });
    clients.srv1 = {
      createProject: vi.fn(),
      listProjects: vi.fn(async () => [
        { id: "p_1", name: "Новый с сервера", createdAt: 1, updatedAt: 5 },
        { id: "p_2", name: "Переименованный", createdAt: 1, updatedAt: 8 },
      ]),
      removeProject: vi.fn(),
      patchProject: vi.fn(),
    };

    const added = await pullServerProjects();
    expect(added).toBe(1);

    const all = await listProjects();
    expect(all.some((item) => item.remoteId === "p_1" && item.name === "Новый с сервера")).toBe(
      true,
    );
    expect(all.find((item) => item.remoteId === "p_2")?.name).toBe("Переименованный");
  });

  it("deleteRemoteProject зовёт сервер и молчит без remoteId", async () => {
    await putServer(server("srv1"));
    clients.srv1 = {
      createProject: vi.fn(),
      listProjects: vi.fn(async () => []),
      removeProject: vi.fn(async () => ({ ok: true })),
      patchProject: vi.fn(),
    };

    expect(
      await deleteRemoteProject({
        id: "local",
        name: "Локальный",
        createdAt: 1,
        updatedAt: 1,
        sessionIds: [],
      }),
    ).toBe(false);
    expect(clients.srv1.removeProject).not.toHaveBeenCalled();

    expect(
      await deleteRemoteProject({
        id: "remote",
        name: "Серверный",
        createdAt: 1,
        updatedAt: 1,
        sessionIds: [],
        serverId: "srv1",
        remoteId: "p_3",
      }),
    ).toBe(true);
    expect(clients.srv1.removeProject).toHaveBeenCalledWith("p_3");
  });
});
