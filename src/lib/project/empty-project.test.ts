import { describe, expect, it } from "vitest";
import { emptyContextLabel } from "@/lib/project/empty-project";
import type { GenaServer, Project } from "@/domain/session";

const project = (patch: Partial<Project> = {}): Project =>
  ({ id: "p1", name: "Афиша", color: "#ff8800", ...patch }) as Project;

const serverProject = (patch: Partial<Project> = {}): Project =>
  ({ id: "p2", name: "Серверный", color: "#00aa88", serverId: "s1", ...patch }) as Project;

const server = (patch: Partial<GenaServer> = {}): GenaServer =>
  ({ id: "s1", name: "Gena Cloud", url: "https://example.test", ...patch }) as GenaServer;

describe("emptyContextLabel: проект и сервер над «Сообщений пока нет»", () => {
  it("диалог вне проекта и без сервера — «Без проекта»", () => {
    expect(emptyContextLabel([], [], null)).toEqual({ project: null, server: "" });
    expect(emptyContextLabel([project()], [], { projectId: undefined })).toEqual({
      project: null,
      server: "",
    });
  });

  it("новый диалог: проект выбран в шапке, в сессии его ещё нет", () => {
    expect(emptyContextLabel([project()], [], null, "p1")).toEqual({
      project: { name: "Афиша", color: "#ff8800" },
      server: "",
    });
  });

  it("проект из сессии важнее выбора в шапке", () => {
    expect(
      emptyContextLabel([project(), project({ id: "p3", name: "Другой" })], [], { projectId: "p1" }, "p3")
        .project?.name,
    ).toBe("Афиша");
  });

  it("серверная сессия без проекта — сервер, а не «Без проекта»", () => {
    expect(emptyContextLabel([], [server()], { serverRef: "s1" })).toEqual({
      project: null,
      server: "Gena Cloud",
    });
  });

  it("серверный черновик из шапки подписывает сервер", () => {
    expect(emptyContextLabel([], [server()], null, null, "s1")).toEqual({
      project: null,
      server: "Gena Cloud",
    });
  });

  it("серверный проект — и проект, и сервер его сервера", () => {
    expect(emptyContextLabel([serverProject()], [server()], null, "p2")).toEqual({
      project: { name: "Серверный", color: "#00aa88" },
      server: "Gena Cloud",
    });
    expect(emptyContextLabel([serverProject()], [server()], { projectId: "p2" }).server).toBe(
      "Gena Cloud",
    );
  });

  it("сервер проекта важнее сервера сессии", () => {
    const other = server({ id: "s2", name: "Свой" });
    expect(emptyContextLabel([serverProject()], [server(), other], { serverRef: "s2" }, "p2").server).toBe(
      "Gena Cloud",
    );
  });

  it("проект удалён на другом устройстве — «Без проекта» без кружка", () => {
    expect(emptyContextLabel([project()], [], { projectId: "p9" }).project).toBeNull();
    expect(emptyContextLabel([project({ name: "   " })], [], { projectId: "p1" }).project).toBeNull();
  });

  it("старые записи: сервер ищется по serverRef", () => {
    expect(emptyContextLabel([], [server()], { serverRef: "s1" }).server).toBe("Gena Cloud");
  });

  it("сервер исчез из справочника — подписи сервера нет", () => {
    expect(emptyContextLabel([], [server()], { serverRef: "s9" }).server).toBe("");
  });

  it("id диалога на сервере не путается с id подключения", () => {
    // serverId — id удалённой сессии; имя сервера по нему искать нельзя.
    expect(emptyContextLabel([], [server()], { serverId: "s1" } as never).server).toBe("");
  });
});
