// @vitest-environment jsdom
import { effectScope, ref, type EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPlace, openRoom, type ShellPath } from "@/domain/messenger/nav";
import { activeSessionId, agents, loadSessions, messages as openMessages } from "@/lib/app/store";
import { clientFor } from "@/lib/server/gena-server";
import { listAllMemberships, listRooms, putMembership, putMessage, putRoom, putServer, putSession } from "@/storage/db";
import { fakeClient, makeAgent, makeMember, makeMessage, makeRoom, makeServer, makeServerRoom, makeSession, resetMessenger, type FakeClient } from "./test-kit";
import { useMessageIndex } from "./useMessageIndex";
import { usePlaceData } from "./usePlaceData";
import { useRoomRoster } from "./useRoomRoster";

vi.mock("@/lib/server/gena-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/gena-server")>()),
  clientFor: vi.fn(),
}));

let scope: EffectScope;
let client: FakeClient;

async function setup(start: ShellPath) {
  const path = ref<ShellPath>(start);
  const error = ref("");
  const preferAgentId = ref<string | null>("agent-1");
  const t = (key: string) => key;
  agents.value = [makeAgent("agent-1"), makeAgent("agent-2")];
  const { place, roster } = scope.run(() => {
    const messages = useMessageIndex();
    const place = usePlaceData({ path, filterPlaceId: ref(null), messages, onMessages: () => {}, t });
    const roster = useRoomRoster({ path, place, preferAgentId, messagesOf: messages.messagesOf, error, t });
    return { place, roster };
  })!;
  await loadSessions();
  await place.reloadShell();
  return { path, error, place, roster };
}

async function openServerRoom(role: "owner" | "guest" = "owner") {
  await putServer(makeServer("srv", role));
  client.listPeopleRooms.mockResolvedValue([makeServerRoom("r1", { engage: [{ memberId: "agent-1" }], capTokens: 50 })]);
  client.getPeopleRoom.mockResolvedValue({
    room: makeServerRoom("r1", {
      engage: [{ memberId: "agent-1" }],
      capTokens: 50,
      models: [{ memberId: "agent-1", name: "Имя agent-1", addedBy: "person:owner" }],
    }),
    members: [{ roomId: "r1", personId: "anna", status: "member", role: "редактор" }],
  });
  const kit = await setup(openRoom("srv", "s1", "r1", { kind: "channel", roomId: "r1" }));
  await kit.place.loadPeopleRooms();
  await kit.roster.loadMemberships();
  return kit;
}

const channelPath = () => openRoom("local", "s1", "c1", { kind: "channel", roomId: "c1" });

beforeEach(() => {
  scope = effectScope();
  client = fakeClient();
  vi.mocked(clientFor).mockReset().mockResolvedValue(client as never);
});

afterEach(async () => {
  scope.stop();
  await resetMessenger();
});

describe("useRoomRoster: на устройстве", () => {
  it("в новом чате перечень живёт в черновике, база не меняется", async () => {
    const { roster } = await setup(openRoom("local", null, "Новый", { kind: "quick" }));
    expect(roster.rosterEngage.value).toEqual([{ memberId: "agent-1" }]);
    await roster.toggleEngage("agent-2");
    expect(roster.draftEngage.value).toEqual([{ memberId: "agent-1" }, { memberId: "agent-2" }]);
    await roster.setEngageLimit("agent-2", "limitTokens", "100");
    expect(roster.rosterEngage.value[1]).toEqual({ memberId: "agent-2", limitTokens: 100 });
    expect(await listRooms()).toEqual([]);
  });

  it("у чата без записи первая правка состава создаёт комнату", async () => {
    await putSession(makeSession("s1"));
    const { roster, place } = await setup(openRoom("local", "s1", "Вклад"));
    await roster.toggleEngage("agent-2");
    const [room] = await listRooms();
    expect(room).toMatchObject({ kind: "chat", sessionId: "s1", title: "Вклад" });
    expect(room?.engage?.map((item) => item.memberId)).toEqual(["agent-1", "agent-2"]);
    expect(place.rooms.value).toHaveLength(1);
  });

  it("лимит канала сохраняется, ноль и мусор его снимают", async () => {
    await putSession(makeSession("s1"));
    await putRoom(makeRoom("c1", { sessionId: "s1", engage: [{ memberId: "agent-1" }] }));
    const { roster } = await setup(channelPath());
    await roster.setEngageLimit("agent-1", "limitMoney", "1.5");
    expect((await listRooms())[0]?.engage).toEqual([{ memberId: "agent-1", limitMoney: 1.5 }]);
    await roster.setEngageLimit("agent-1", "limitMoney", "нет");
    expect((await listRooms())[0]?.engage).toEqual([{ memberId: "agent-1" }]);
  });

  it("человек попадает в состав канала, роль не заводит вторую запись", async () => {
    await putSession(makeSession("s1"));
    await putRoom(makeRoom("c1", { sessionId: "s1" }));
    const { roster } = await setup(channelPath());
    await roster.addChannelPerson("  Анна ");
    await roster.addChannelPerson("   ");
    const [anna] = await listAllMemberships();
    expect(anna).toMatchObject({ scope: "channel", scopeId: "c1", name: "Анна", status: "member" });
    await roster.setMemberRole(anna!.memberId, "редактор");
    const stored = await listAllMemberships();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ role: "редактор", name: "Анна" });
    expect(roster.mentionPeople.value).toEqual([{ id: anna!.memberId, name: "Анна" }]);
  });

  it("расход открытого канала считается по ленте, закрытого — по истории списка", async () => {
    await putSession(makeSession("s1"));
    await putRoom(makeRoom("c1", { sessionId: "s1", capTokens: 100, engage: [{ memberId: "agent-1" }] }));
    const reply = (id: string, tokens: number) =>
      makeMessage(id, "s1", { role: "assistant", usage: { prompt_tokens: tokens, completion_tokens: 0 } });
    await putMessage(reply("m1", 10));
    const { roster } = await setup(channelPath());
    expect(roster.channelGate.value?.roomCap.tokens).toBe(100);
    expect(roster.channelGate.value?.spentRoom.tokens).toBe(10);
    activeSessionId.value = "s1";
    openMessages.value = [reply("m1", 10), reply("m2", 7)];
    expect(roster.channelGate.value?.spentRoom.tokens).toBe(17);
  });

  it("передать роль может только тот, кто на ней сидит", async () => {
    await putSession(makeSession("s1"));
    await putRoom(makeRoom("c1", { sessionId: "s1" }));
    await putMembership(makeMember("c1", "person:local", { status: "owner" }));
    const { roster, place } = await setup(channelPath());
    await roster.loadMemberships();
    expect(roster.canDelegateRole.value).toBe(false);
    place.rooms.value = [
      makeRoom("c1", { sessionId: "s1", channelRoles: [{ role: "редактор", memberIds: ["person:local"] }] as never }),
    ];
    expect(roster.canDelegateRole.value).toBe(true);
  });
});

describe("useRoomRoster: на сервере", () => {
  it("состав, перечень и лимиты приходят с сервера", async () => {
    const { roster } = await openServerRoom();
    expect(roster.mentionPeople.value).toEqual([{ id: "anna", name: "Имя anna" }]);
    expect(roster.rosterEngage.value).toEqual([{ memberId: "agent-1" }]);
    expect(roster.rosterCapTokens.value).toBe(50);
    expect(roster.ownModels.value.map((item) => item.id)).toEqual(["agent-2"]);
  });

  it("хозяин меняет перечень на сервере, база не трогается", async () => {
    const { roster } = await openServerRoom();
    await roster.toggleEngage("agent-2");
    expect(client.patchPeopleRoom).toHaveBeenCalledWith("r1", {
      engage: [{ memberId: "agent-1" }, { memberId: "agent-2" }],
      capTokens: 50,
      capMoney: 0,
    });
    expect(roster.rosterEngage.value).toHaveLength(2);
    expect(await listRooms()).toEqual([]);
  });

  it("гость без прав перечень и роли не меняет", async () => {
    client.status.mockResolvedValue({ role: "guest", accessId: "нет", workspace: false });
    const { roster } = await openServerRoom("guest");
    await roster.toggleEngage("agent-2");
    await roster.setMemberRole("anna", "автор");
    expect(client.patchPeopleRoom).not.toHaveBeenCalled();
    expect(client.patchPeopleRoomMember).not.toHaveBeenCalled();
  });

  it("отказ при добавлении человека уходит в поле ошибки", async () => {
    const { roster, error } = await openServerRoom();
    client.addPerson.mockRejectedValue(new Error("код занят"));
    await roster.addChannelPerson("Анна", "code-1");
    expect(error.value).toBe("код занят");
  });

  it("на странице места составом служат люди сервера", async () => {
    await putServer(makeServer("srv"));
    const { roster } = await setup(openPlace("srv"));
    await roster.loadMemberships();
    expect(roster.mentionPeople.value.map((item) => item.id)).toEqual(["person:owner", "anna"]);
  });
});
