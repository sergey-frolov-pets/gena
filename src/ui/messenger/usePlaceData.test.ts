// @vitest-environment jsdom
import { effectScope, nextTick, ref, type EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_PATH, openPlace, openRoom, type ShellPath } from "@/domain/messenger/nav";
import { loadSessions, sessions } from "@/lib/app/store";
import { clientFor, type ServerPeopleRoom } from "@/lib/server/gena-server";
import { listAllMessages, putMembership, putMessage, putRoom, putServer, putSession } from "@/storage/db";
import { fakeClient, makeMember, makeMessage, makePerson, makeRoom, makeServer, makeServerRoom, makeSession, resetMessenger, type FakeClient } from "./test-kit";
import { useMessageIndex } from "./useMessageIndex";
import { usePlaceData } from "./usePlaceData";

vi.mock("@/storage/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/storage/db")>();
  return { ...real, listAllMessages: vi.fn(real.listAllMessages) };
});
vi.mock("@/lib/server/gena-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/gena-server")>()),
  clientFor: vi.fn(),
}));

let scope: EffectScope;
let client: FakeClient;

function setup(start: ShellPath = HOME_PATH) {
  const path = ref<ShellPath>({ ...start });
  const filterPlaceId = ref<string | null>(null);
  const onMessages = vi.fn();
  const { messages, place } = scope.run(() => {
    const messages = useMessageIndex();
    return { messages, place: usePlaceData({ path, filterPlaceId, messages, onMessages, t: (key) => key }) };
  })!;
  return { path, filterPlaceId, onMessages, messages, place };
}

beforeEach(() => {
  scope = effectScope();
  client = fakeClient();
  vi.mocked(clientFor).mockReset().mockResolvedValue(client as never);
  vi.mocked(listAllMessages).mockClear();
});

afterEach(async () => {
  scope.stop();
  await resetMessenger();
});

describe("usePlaceData", () => {
  it("обновление списка берёт из базы комнаты и новое сообщение, но не всю историю", async () => {
    await putSession(makeSession("s1"));
    await putMessage(makeMessage("m1", "s1"));
    await loadSessions();
    const { place, messages, onMessages } = setup();
    await place.reloadShell();
    expect(place.rooms.value).toEqual([]);

    await putRoom(makeRoom("c1"));
    await putMembership(makeMember("c1", "anna"));
    await putMessage(makeMessage("m2", "s1", { createdAt: 2 }));
    await place.reloadShell();
    expect(place.rooms.value.map((room) => room.id)).toEqual(["c1"]);
    expect(place.filterMemberships.value.map((item) => item.memberId)).toEqual(["anna"]);
    expect(messages.messagesOf("s1").map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(onMessages).toHaveBeenCalledTimes(2);
    expect(listAllMessages).toHaveBeenCalledTimes(1);
  });

  it("на своём устройстве человек хозяин, на сервере — по роли", async () => {
    await putServer(makeServer("srv", "guest"));
    const { path, filterPlaceId, place } = setup();
    await place.reloadShell();
    expect(place.canManageChannel()).toBe(true);
    filterPlaceId.value = "srv";
    expect(place.currentPlaceId()).toBe("srv");
    expect(place.canManageChannel()).toBe(false);
    path.value = openPlace("local");
    expect(place.currentPlaceId()).toBe("local");
    expect(place.placeTitleOf("srv")).toBe("Сервер srv");
    expect(place.placeTitleOf("нет такого")).toBe("messenger.placeUnknown");
  });

  it("комнаты сервера делятся на каналы и разговоры, себя среди людей нет", async () => {
    await putServer(makeServer("srv"));
    client.listPeopleRooms.mockResolvedValue([makeServerRoom("r1"), makeServerRoom("r2", { kind: "dm" })]);
    client.listPeople.mockResolvedValue([makePerson("person:owner", { status: "owner" }), makePerson("anna")]);
    const { path, place } = setup(openPlace("srv"));
    await place.reloadShell();
    await place.loadPeopleRooms();
    expect(place.serverChannels.value.map((room) => room.id)).toEqual(["r1"]);
    expect(place.serverPeopleRooms.value.map((room) => room.id)).toEqual(["r2"]);
    await expect.poll(() => place.placePeopleContacts.value.map((person) => person.id)).toEqual(["anna"]);
    expect(place.peopleRoom.value).toBeNull();
    path.value = openRoom("srv", "s1", "r1", { kind: "channel", roomId: "r1" });
    expect(place.peopleRoom.value).toEqual({ placeId: "srv", roomId: "r1" });
  });

  it("ответ сервера после смены места не применяется", async () => {
    await putServer(makeServer("srv"));
    let answer: (rooms: ServerPeopleRoom[]) => void = () => {};
    client.listPeopleRooms.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { path, place } = setup(openPlace("srv"));
    await place.reloadShell();
    const loading = place.loadPeopleRooms();
    await expect.poll(() => client.listPeopleRooms.mock.calls.length).toBe(1);
    path.value = openPlace("local");
    answer([makeServerRoom("r1")]);
    await loading;
    expect(place.peopleRooms.value).toEqual([]);
  });

  it("смена места заново ищет сервер с рабочей папкой", async () => {
    await putServer(makeServer("srv"));
    const { path, place } = setup();
    await place.reloadShell();
    await expect.poll(() => place.workspaceChecked.value).toBe(true);
    expect(place.workspaceServerId.value).toBe("");
    client.status.mockResolvedValue({ role: "owner", workspace: true });
    path.value = openPlace("srv");
    await nextTick();
    await expect.poll(() => place.workspaceServerId.value).toBe("srv");
  });

  it("проект канала берётся из комнаты, а если пусто — из диалога", () => {
    sessions.value = [makeSession("s1", { projectId: "p1" })];
    const { place } = setup();
    expect(place.channelProjectIdOf(makeRoom("c1", { sessionId: "s1", projectId: "p2" }))).toBe("p2");
    expect(place.channelProjectIdOf(makeRoom("c1", { sessionId: "s1" }))).toBe("p1");
    expect(place.channelProjectIdOf(makeRoom("c1"))).toBeNull();
  });
});
