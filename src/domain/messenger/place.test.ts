import { describe, expect, it } from "vitest";
import { LOCAL_PLACE_ID, placeIdOfProject, placeOfSession } from "./place";

describe("placeOfSession", () => {
  it("локальный диалог остаётся на локальном месте", () => {
    expect(placeOfSession({})).toEqual({ kind: "local", placeId: LOCAL_PLACE_ID });
  });

  it("серверный диалог берёт место из serverRef", () => {
    expect(placeOfSession({ serverRef: "srv1", serverId: "remote-9" })).toEqual({
      kind: "server",
      placeId: "srv1",
      remoteSessionId: "remote-9",
    });
  });

  it("старый серверный диалог без serverRef не выдаёт serverId за место", () => {
    expect(placeOfSession({ serverId: "remote-9" })).toEqual({
      kind: "server",
      placeId: null,
      remoteSessionId: "remote-9",
    });
  });
});

describe("placeIdOfProject", () => {
  it("проект без сервера лежит на локальном месте", () => {
    expect(placeIdOfProject({})).toBe(LOCAL_PLACE_ID);
  });

  it("серверный проект лежит на своём сервере", () => {
    expect(placeIdOfProject({ serverId: "srv1" })).toBe("srv1");
  });
});
