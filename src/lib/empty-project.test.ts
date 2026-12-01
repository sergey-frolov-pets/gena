import { describe, expect, it } from "vitest";
import { emptyContextLabel } from "./empty-project";
import type { GenaServer, Project } from "@/domain/session";

const project = (patch: Partial<Project> = {}): Project =>
  ({ id: "p1", name: "Афиша", color: "#ff8800", ...patch }) as Project;

const server = (patch: Partial<GenaServer> = {}): GenaServer =>
  ({ id: "s1", name: "Gena Cloud", url: "https://example.test", ...patch }) as GenaServer;

describe("emptyContextLabel: проект и сервер над «Сообщений пока нет»", () => {
  it("диалог вне проекта и без сервера — «Без проекта» без имени", () => {
    expect(emptyContextLabel([], [], null)).toEqual({ project: null, server: "" });
    expect(emptyContextLabel([project()], [], { projectId: undefined })).toEqual({
      project: null,
      server: "",
    });
  });

  it("проект известен — имя и цвет метки", () => {
    expect(emptyContextLabel([project()], [], { projectId: "p1" })).toEqual({
      project: { name: "Афиша", color: "#ff8800" },
      server: "",
    });
  });

  it("проект удалён на другом устройстве — «Без проекта», а не пустой кружок", () => {
    expect(emptyContextLabel([project()], [], { projectId: "p2" }).project).toBeNull();
    expect(emptyContextLabel([project({ name: "   " })], [], { projectId: "p1" }).project).toBeNull();
  });

  it("диалог на сервере — имя сервера, проект тоже виден", () => {
    expect(
      emptyContextLabel([project()], [server()], { projectId: "p1", serverId: "s1" }),
    ).toEqual({ project: { name: "Афиша", color: "#ff8800" }, server: "Gena Cloud" });
  });

  it("старые записи: сервер ищется по serverRef, а не только по serverId", () => {
    expect(emptyContextLabel([], [server()], { serverRef: "s1" }).server).toBe("Gena Cloud");
  });

  it("сервер исчез из справочника — подписи сервера нет", () => {
    expect(emptyContextLabel([], [server()], { serverId: "s9" }).server).toBe("");
  });
});
