// @vitest-environment jsdom
import { effectScope, ref, type EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { relocateRoom } from "@/application/messenger-relocate";
import { HOME_PATH, openPlace, openRoom, type ShellPath } from "@/domain/messenger/nav";
import { loadSessions, sessions } from "@/lib/app/store";
import { clientFor } from "@/lib/server/gena-server";
import { getSession, listAllMemberships, listMessages, listRooms, putMembership, putMessage, putProject, putRoom, putServer, putSession } from "@/storage/db";
import { fakeClient, makeMember, makeMessage, makeRoom, makeServer, makeSession, resetMessenger, type FakeClient } from "./test-kit";
import { rowKey, useListActions } from "./useListActions";
import { useMessageIndex } from "./useMessageIndex";
import { usePlaceData } from "./usePlaceData";

vi.mock("@/application/messenger-relocate", () => ({ relocateRoom: vi.fn(async () => {}) }));
vi.mock("@/lib/server/gena-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/gena-server")>()),
  clientFor: vi.fn(),
}));

const PLACES = [
  { id: "local", kind: "local" as const, title: "Устройство" },
  { id: "srv", kind: "server" as const, title: "Сервер" },
];

let scope: EffectScope;
let client: FakeClient;

async function setup(start: ShellPath = HOME_PATH) {
  const path = ref<ShellPath>({ ...start });
  const revealRelocate = vi.fn(async () => {});
  const t = (key: string) => key;
  const { place, actions } = scope.run(() => {
    const place = usePlaceData({ path, filterPlaceId: ref(null), messages: useMessageIndex(), onMessages: () => {}, t });
    return { place, actions: useListActions({ path, place, places: () => PLACES, revealRelocate, t }) };
  })!;
  await loadSessions();
  await place.reloadShell();
  return { path, place, actions, revealRelocate };
}

beforeEach(() => {
  scope = effectScope();
  client = fakeClient();
  vi.mocked(clientFor).mockReset().mockResolvedValue(client as never);
  vi.mocked(relocateRoom).mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  scope.stop();
  await resetMessenger();
});

describe("useListActions: выбор и избранное", () => {
  it("строка выбирается и снимается, выход из выбора очищает список", async () => {
    const { actions } = await setup();
    actions.startSelect();
    actions.toggleSelected("session:a");
    actions.toggleSelected("session:b");
    actions.toggleSelected("session:a");
    expect(actions.selectedKeys.value).toEqual(["session:b"]);
    actions.stopSelect();
    expect(actions.selecting.value).toBe(false);
    expect(actions.selectedKeys.value).toEqual([]);
  });

  it("закрепляет чат и канал вместе, повтор открепляет оба", async () => {
    await putSession(makeSession("s1", { pinned: true }));
    await putRoom(makeRoom("c1"));
    const { actions, place } = await setup();
    actions.toggleSelected(rowKey("session", "s1"));
    actions.toggleSelected(rowKey("channel", "c1"));
    expect(actions.selectedAllPinned.value).toBe(false);
    await actions.pinSelected();
    expect(sessions.value[0]?.pinned).toBe(true);
    expect(place.rooms.value[0]?.pinned).toBe(true);
    expect(actions.selectedAllPinned.value).toBe(true);
    await actions.pinSelected();
    expect(sessions.value[0]?.pinned).toBe(false);
    expect((await listRooms())[0]?.pinned).toBe(false);
  });
});

describe("useListActions: удаление", () => {
  it("чат уходит с сообщениями и своей комнатой, комната проекта остаётся", async () => {
    await putSession(makeSession("s1"));
    await putMessage(makeMessage("m1", "s1"));
    await putRoom(makeRoom("own", { kind: "chat", sessionId: "s1" }));
    await putRoom(makeRoom("project", { kind: "project", sessionId: "s1" }));
    const { actions, path } = await setup(openRoom("local", "s1", "s1"));
    actions.askDelete([rowKey("session", "s1")], "s1", false);
    expect(await getSession("s1")).toBeTruthy();
    await actions.confirmDelete();
    expect(actions.pendingDelete.value).toBeNull();
    expect(await getSession("s1")).toBeUndefined();
    expect(await listMessages("s1")).toEqual([]);
    expect((await listRooms()).map((room) => room.id)).toEqual(["project"]);
    expect(path.value.level).toBe("home");
  });

  it("канал уходит с диалогом и составом, чужой состав остаётся", async () => {
    await putSession(makeSession("s1"));
    await putRoom(makeRoom("c1", { sessionId: "s1" }));
    await putMembership(makeMember("c1", "anna"));
    await putMembership(makeMember("c2", "boris"));
    const { actions, place } = await setup();
    actions.toggleSelected(rowKey("channel", "c1"));
    actions.askDeleteSelected();
    expect(actions.pendingDelete.value).toMatchObject({ title: "c1", channel: true, many: false });
    await actions.confirmDelete();
    expect(place.rooms.value).toEqual([]);
    expect(sessions.value).toEqual([]);
    expect((await listAllMemberships()).map((item) => item.memberId)).toEqual(["boris"]);
  });

  it("комната сервера удаляется на сервере вместе с локальной копией диалога", async () => {
    await putServer(makeServer("srv"));
    await putSession(makeSession("s1", { serverRef: "srv", tags: ["people-room:r1"] }));
    const { actions } = await setup(openPlace("srv"));
    actions.askDelete([rowKey("server", "r1")], "r1", true);
    await actions.confirmDelete();
    expect(client.deletePeopleRoom).toHaveBeenCalledWith("r1");
    expect(sessions.value).toEqual([]);
  });

  it("отказ сервера показан, локальная копия цела", async () => {
    await putServer(makeServer("srv"));
    await putSession(makeSession("s1", { serverRef: "srv", tags: ["people-room:r1"] }));
    client.deletePeopleRoom.mockRejectedValue(new Error("нельзя"));
    const { actions } = await setup(openPlace("srv"));
    actions.askDelete([rowKey("server", "r1")], "r1", true);
    await actions.confirmDelete();
    expect(actions.deleteError.value).toBe("нельзя");
    expect(sessions.value).toHaveLength(1);
  });
});

describe("useListActions: перенос", () => {
  it("перенос открытого чата зовёт сценарий и возвращает к списку", async () => {
    await putSession(makeSession("s1", { projectId: "p1" }));
    await putProject({ id: "p1", name: "Сад", createdAt: 1, updatedAt: 1, sessionIds: [] });
    const { actions, path, revealRelocate } = await setup(openRoom("local", "s1", "s1"));
    actions.askRelocateSession("move", sessions.value[0]!);
    expect(revealRelocate).toHaveBeenCalled();
    expect(actions.relocatePlaceChoices.value.map((item) => item.id)).toEqual(["local", "srv"]);
    expect(actions.relocateProjectId.value).toBe("p1");
    actions.chooseRelocatePlace("srv");
    expect(actions.relocateProjectId.value).toBe("");
    await actions.confirmRelocate();
    expect(relocateRoom).toHaveBeenCalledWith("move", { kind: "session", id: "s1" }, { placeId: "srv", projectId: null });
    expect(actions.pendingRelocate.value).toBeNull();
    expect(path.value.level).toBe("home");
  });

  it("копия не закрывает открытый чат", async () => {
    await putSession(makeSession("s1"));
    const { actions, path } = await setup(openRoom("local", "s1", "s1"));
    actions.askRelocateSession("copy", sessions.value[0]!);
    await actions.confirmRelocate();
    expect(path.value.level).toBe("room");
  });

  it("чат вместе с комнатой сервера можно перенести только в пределах сервера", async () => {
    await putServer(makeServer("srv"));
    await putSession(makeSession("s1", { serverRef: "srv" }));
    const { actions } = await setup(openPlace("srv"));
    actions.toggleSelected(rowKey("session", "s1"));
    actions.toggleSelected(rowKey("server", "r1"));
    actions.askRelocateSelected("move");
    expect(actions.pendingRelocate.value).toMatchObject({ many: true, serverRoom: true, sourcePlaceId: "srv" });
    expect(actions.relocatePlaceChoices.value.map((item) => item.id)).toEqual(["srv"]);
  });

  it("ошибка остаётся в форме, повторить можно сразу", async () => {
    await putSession(makeSession("s1"));
    vi.mocked(relocateRoom).mockRejectedValueOnce(new Error("сюда перенести нельзя"));
    const { actions } = await setup();
    actions.askRelocateSession("move", sessions.value[0]!);
    await actions.confirmRelocate();
    expect(actions.relocateError.value).toBe("сюда перенести нельзя");
    expect(actions.pendingRelocate.value).not.toBeNull();
    expect(actions.relocateBusy.value).toBe(false);
  });
});
