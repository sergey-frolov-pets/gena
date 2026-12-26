/**
 * Состав открытой комнаты: участники, роли, кого звать и лимиты расхода.
 *
 * Состав комнаты сервера хранит сервер, остальных — база. Перечень нового
 * чата живёт в черновике, пока сессии ещё нет.
 */
import { computed, ref, type Ref } from "vue";
import { isAutonomousRole } from "@/domain/messenger/autonomous";
import { channelSpend, roomCapOf } from "@/domain/messenger/channel-gate";
import type { Membership } from "@/domain/messenger/member";
import type { ShellPath } from "@/domain/messenger/nav";
import { LOCAL_PLACE_ID } from "@/domain/messenger/place";
import { chatRoomId, projectRoomId, type EngageEntry, type Room } from "@/domain/messenger/room";
import { LOCAL_PERSON_ID, actorCanAddPerson, buildRoster, contactKindOf } from "@/domain/messenger/roster";
import { readModelPrices } from "@/domain/provider-account";
import type { TranslateFn } from "@/i18n/types";
import { activeSessionId, agents, messages, sessions } from "@/lib/app/store";
import { clientFor, type ServerPerson, type ServerRoomEngage } from "@/lib/server/gena-server";
import { newId } from "@/shared/id";
import { listMemberships, putMembership, putRoom } from "@/storage/db";
import type { Message } from "@/storage/types";
import type { PlaceData } from "./usePlaceData";

export interface RoomRosterDeps {
  path: Ref<ShellPath>;
  place: PlaceData;
  /** Агент, выбранный для ещё не созданного чата. */
  preferAgentId: Ref<string | null>;
  messagesOf: (sessionId: string) => Message[];
  /** Куда писать отказ сервера. */
  error: Ref<string>;
  t: TranslateFn;
}

export function useRoomRoster({ path, place, preferAgentId, messagesOf, error, t }: RoomRosterDeps) {
  const {
    actor,
    canManageChannel,
    currentPlaceId,
    loadPlacePeople,
    peopleRoom,
    peopleRooms,
    peopleSelf,
    placePeople,
    placePeopleContacts,
    projects,
    rooms,
    servers,
  } = place;

  const memberships = ref<Membership[]>([]);

  /** Перечень нового чата, пока сессии ещё нет. */
  const draftEngage = ref<EngageEntry[] | null>(null);

  const serverEngage = ref<ServerRoomEngage[]>([]);
  const serverCapTokens = ref(0);
  const serverCapMoney = ref(0);
  const roomModelIds = ref<string[] | null>(null);

  const mentionPeople = computed(() =>
    memberships.value
      .filter((item) => item.memberKind === "person")
      .map((item) => ({ id: item.memberId, name: item.name || item.memberId })),
  );

  async function refreshPeopleMemberships(roomId: string): Promise<void> {
    const placeId = path.value.placeId;
    const server = placeId ? servers.value.find((item) => item.id === placeId) : undefined;
    if (!server) return;
    try {
      const client = await clientFor(server);
      const [payload, people] = await Promise.all([client.getPeopleRoom(roomId), client.listPeople()]);
      if (path.value.roomId !== roomId) return;
      const names = new Map<string, string>(people.map((person: ServerPerson) => [person.id, person.name]));
      memberships.value = payload.members.map((member) => ({
        id: `${member.roomId}:${member.personId}`,
        scope: "chat",
        scopeId: roomId,
        memberId: member.personId,
        memberKind: "person",
        status: member.status,
        role: member.role,
        canAddOwnModel: Boolean(member.canAddOwnModel),
        name: names.get(member.personId) || member.personId,
      }));
      roomModelIds.value = (payload.room.models ?? []).map((model) => model.memberId);
      serverEngage.value = payload.room.engage ?? [];
      serverCapTokens.value = payload.room.capTokens ?? 0;
      serverCapMoney.value = payload.room.capMoney ?? 0;
      const index = peopleRooms.value.findIndex((room) => room.id === roomId);
      if (index >= 0) peopleRooms.value[index] = payload.room;
    } catch {
      if (path.value.roomId === roomId) {
        memberships.value = [];
        roomModelIds.value = [];
      }
    }
  }

  async function loadMemberships(): Promise<void> {
    const placeId = currentPlaceId();
    if (!placeId) {
      memberships.value = [];
      return;
    }
    if (peopleRoom.value) {
      await refreshPeopleMemberships(peopleRoom.value.roomId);
      return;
    }
    if (path.value.level === "room" && path.value.roomKind === "project" && path.value.projectId) {
      memberships.value = await listMemberships("project", path.value.projectId);
      return;
    }
    if (path.value.level === "room" && path.value.roomKind === "channel" && path.value.roomId) {
      if (peopleRooms.value.some((room) => room.id === path.value.roomId)) {
        await refreshPeopleMemberships(path.value.roomId);
        return;
      }
      memberships.value = await listMemberships("channel", path.value.roomId);
      return;
    }
    if (path.value.level === "room" && path.value.sessionId) {
      memberships.value = await listMemberships("chat", path.value.sessionId);
      return;
    }
    if (placeId !== LOCAL_PLACE_ID) {
      await loadPlacePeople();
      memberships.value = placePeople.value.map((person) => ({
        id: person.id,
        scope: "place",
        scopeId: placeId,
        memberId: person.id,
        memberKind: "person",
        status: person.status,
        canAddOwnModel: Boolean(person.canAddOwnModel),
        name: person.name,
      }));
      return;
    }
    memberships.value = await listMemberships("place", placeId);
  }

  const openChannelRoom = computed(() => {
    const id = path.value.roomId;
    if (!id || path.value.roomKind !== "channel") return null;
    return rooms.value.find((room) => room.id === id) ?? null;
  });

  const openServerRoom = computed(() => {
    const id = path.value.roomId;
    if (!id || path.value.placeId === LOCAL_PLACE_ID) return null;
    return peopleRooms.value.find((room) => room.id === id) ?? null;
  });

  /** Локальный чат, быстрый вопрос и проект тоже держат перечень вовлечения. */
  const localEngageable = computed(() => {
    if (path.value.level !== "room" || openServerRoom.value) return false;
    const kind = path.value.roomKind;
    return kind === "channel" || kind === "chat" || kind === "quick" || kind === "project";
  });

  const rosterEngageable = computed(
    () => localEngageable.value || path.value.roomKind === "channel" || Boolean(openServerRoom.value),
  );

  function currentEngageAgentId(): string | null {
    const session = path.value.sessionId
      ? sessions.value.find((item) => item.id === path.value.sessionId)
      : undefined;
    return session?.agentId ?? preferAgentId.value;
  }

  /** Сохранённая комната чата или проекта. У старого чата записи ещё нет. */
  const storedEngageRoom = computed(() => {
    const roomId = path.value.roomId;
    if (roomId) {
      const byId = rooms.value.find((room) => room.id === roomId);
      if (byId) return byId;
    }
    if (path.value.sessionId) {
      const bySession = rooms.value.find((room) => room.sessionId === path.value.sessionId && room.kind !== "channel");
      if (bySession) return bySession;
    }
    if (path.value.projectId) {
      return rooms.value.find((room) => room.kind === "project" && room.projectId === path.value.projectId) ?? null;
    }
    return null;
  });

  const rosterEngage = computed(() => {
    if (openServerRoom.value) return serverEngage.value;
    if (openChannelRoom.value) return openChannelRoom.value.engage ?? [];
    if (!localEngageable.value) return [];
    if (draftEngage.value) return draftEngage.value;
    if (storedEngageRoom.value?.engage) return storedEngageRoom.value.engage;
    const agentId = currentEngageAgentId();
    return agentId ? [{ memberId: agentId }] : [];
  });

  const rosterCapTokens = computed(
    () => openChannelRoom.value?.capTokens ?? storedEngageRoom.value?.capTokens ?? serverCapTokens.value,
  );

  const rosterCapMoney = computed(
    () => openChannelRoom.value?.capMoney ?? storedEngageRoom.value?.capMoney ?? serverCapMoney.value,
  );

  const rosterChannel = computed(() => path.value.roomKind === "channel" || Boolean(openServerRoom.value));

  const ownModels = computed(() => {
    const present = new Set(roomModelIds.value ?? []);
    return agents.value
      .filter((agent) => !present.has(agent.id))
      .map((agent) => ({ id: agent.id, name: agent.name }));
  });

  const rosterRows = computed(() => {
    const fromMemberships = memberships.value
      .filter((item) => item.memberKind === "person" && item.memberId !== LOCAL_PERSON_ID)
      .map((item) => ({
        id: item.memberId,
        name: item.name || item.memberId,
        status: item.status,
        role: item.role,
      }));
    const fromPlace =
      path.value.level === "place" && path.value.placeId !== LOCAL_PLACE_ID
        ? placePeopleContacts.value.map((person) => ({
            id: person.id,
            name: person.name,
            status: person.status,
          }))
        : [];
    return buildRoster({
      localPersonName: t("messenger.you"),
      actor: actor.value,
      agents: agents.value,
      memberships: memberships.value,
      people: fromPlace.length > 0 ? fromPlace : fromMemberships,
    });
  });

  /** Открытый чат берём из ленты: в ней уже есть то, что список ещё не догнал. */
  function channelMessages(sessionId: string): Message[] {
    if (activeSessionId.value === sessionId) {
      const live = messages.value.filter((item) => item.sessionId === sessionId);
      if (live.length > 0) return live;
    }
    return messagesOf(sessionId);
  }

  const channelGate = computed(() => {
    const local = openChannelRoom.value;
    const remote = openServerRoom.value;
    const chatRoom =
      !local && !remote && localEngageable.value
        ? {
            engage: rosterEngage.value,
            capTokens: storedEngageRoom.value?.capTokens,
            capMoney: storedEngageRoom.value?.capMoney,
            capCalls: storedEngageRoom.value?.capCalls,
          }
        : null;
    const room = local
      ? local
      : remote
        ? {
            engage: serverEngage.value,
            capTokens: serverCapTokens.value,
            capMoney: serverCapMoney.value,
          }
        : chatRoom;
    if (!room || !path.value.sessionId) return null;
    const session = sessions.value.find((item) => item.id === path.value.sessionId);
    const agent = agents.value.find((item) => item.id === (session?.agentId ?? preferAgentId.value));
    const spend = channelSpend(
      channelMessages(path.value.sessionId).map((item) => ({
        ...item,
        responderId: item.responderId || session?.agentId,
      })),
      readModelPrices(),
      agent?.settings.llmModel ?? "",
    );
    return {
      engage: room.engage ?? [],
      roomCap: roomCapOf(room),
      spentRoom: spend.room,
      spentByMember: spend.byMember,
      moneyUnknown: spend.moneyUnknown,
      autonomousIds: memberships.value
        .filter((item) => isAutonomousRole(item.role))
        .map((item) => item.memberId),
    };
  });

  const channelWorkflow = computed(() => {
    const room = openChannelRoom.value;
    if (!room?.workflowScript && !room?.workflowPrompt) return null;
    return {
      seats: room.channelRoles ?? [],
      delegates: room.roleDelegates ?? [],
      script: room.workflowScript ?? "",
      prompt: room.workflowPrompt ?? "",
    };
  });

  const channelRoleMembers = computed(() => {
    const seen = new Map<string, string>();
    const selfId = peopleSelf.value?.id || LOCAL_PERSON_ID;
    seen.set(selfId, peopleSelf.value?.name || t("messenger.you"));
    for (const item of memberships.value) {
      seen.set(
        item.memberId,
        item.name || agents.value.find((agent) => agent.id === item.memberId)?.name || item.memberId,
      );
    }
    for (const entry of openChannelRoom.value?.engage ?? []) {
      const agent = agents.value.find((item) => item.id === entry.memberId);
      if (agent) seen.set(agent.id, agent.name);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  });

  const channelProject = computed(() => {
    const id = openChannelRoom.value?.projectId;
    if (!id) return null;
    return projects.value.find((item) => item.id === id) ?? null;
  });

  const canDelegateRole = computed(() => {
    const room = openChannelRoom.value;
    if (!room) return false;
    const selfId = peopleSelf.value?.id || LOCAL_PERSON_ID;
    const seated = (room.channelRoles ?? []).some((seat) => seat.memberIds.includes(selfId));
    if (!seated) return false;
    const mine = memberships.value.find((item) => item.memberId === selfId);
    if (mine) return mine.canAddOwnModel || mine.status === "owner" || mine.status === "admin";
    return actor.value.canAddOwnModel || actor.value.status === "owner" || actor.value.status === "admin";
  });

  async function addChannelPerson(name: string, accessId = ""): Promise<void> {
    if (!actorCanAddPerson(actor.value)) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const placeId = path.value.placeId ?? LOCAL_PLACE_ID;
    if (placeId !== LOCAL_PLACE_ID) {
      const server = servers.value.find((item) => item.id === placeId);
      if (!server || !accessId.trim()) return;
      try {
        const client = await clientFor(server);
        const person = await client.addPerson({ name: trimmed, accessId: accessId.trim() });
        const room = openServerRoom.value;
        if (room) await client.addPeopleRoomMember(room.id, person.id);
        await loadPlacePeople();
        await loadMemberships();
      } catch (err) {
        error.value = err instanceof Error ? err.message : String(err);
      }
      return;
    }
    const room = openChannelRoom.value;
    await putMembership({
      id: newId("mem"),
      scope: room ? "channel" : "place",
      scopeId: room?.id ?? placeId,
      memberId: newId("person"),
      memberKind: "person",
      status: "member",
      canAddOwnModel: false,
      name: trimmed,
    });
    await loadMemberships();
  }

  async function addOwnModel(memberId: string): Promise<void> {
    const room = openServerRoom.value;
    const agent = agents.value.find((item) => item.id === memberId);
    const placeId = path.value.placeId;
    if (!room || !agent || !placeId || !actor.value.canAddOwnModel) return;
    const server = servers.value.find((item) => item.id === placeId);
    if (!server) return;
    try {
      const client = await clientFor(server);
      await client.addPeopleRoomModel(room.id, agent.id, agent.name);
      await refreshPeopleMemberships(room.id);
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function persistServerEngage(engage: ServerRoomEngage[]): Promise<void> {
    const room = openServerRoom.value;
    const placeId = path.value.placeId;
    if (!room || !placeId || !canManageChannel()) return;
    const server = servers.value.find((item) => item.id === placeId);
    if (!server) return;
    const client = await clientFor(server);
    const updated = await client.patchPeopleRoom(room.id, {
      engage,
      capTokens: serverCapTokens.value,
      capMoney: serverCapMoney.value,
    });
    serverEngage.value = updated.engage ?? [];
    peopleRooms.value = peopleRooms.value.map((item) => (item.id === updated.id ? updated : item));
  }

  async function saveLocalEngage(engage: EngageEntry[]): Promise<void> {
    const sessionId = path.value.sessionId;
    if (!sessionId || !canManageChannel()) return;
    const existing = openChannelRoom.value ?? storedEngageRoom.value;
    const now = Date.now();
    const projectId = path.value.projectId ?? undefined;
    const kind = path.value.roomKind === "project" ? "project" : path.value.roomKind === "channel" ? "channel" : "chat";
    const room: Room = existing
      ? { ...existing, engage, updatedAt: now, sessionId: existing.sessionId ?? sessionId }
      : {
          id:
            path.value.roomId ||
            (projectId ? projectRoomId(projectId) : chatRoomId(sessionId)),
          placeId: path.value.placeId ?? LOCAL_PLACE_ID,
          kind,
          title: path.value.roomTitle || "",
          sessionId: kind === "project" ? sessionId : sessionId,
          ...(projectId ? { projectId } : {}),
          engage,
          createdAt: now,
          updatedAt: now,
        };
    await putRoom(room);
    rooms.value = [...rooms.value.filter((item) => item.id !== room.id), room];
  }

  async function toggleEngage(memberId: string): Promise<void> {
    if (openServerRoom.value) {
      const engage = serverEngage.value;
      const next = engage.some((item) => item.memberId === memberId)
        ? engage.filter((item) => item.memberId !== memberId)
        : [...engage, { memberId }];
      await persistServerEngage(next);
      return;
    }
    if (!rosterEngageable.value || !canManageChannel()) return;
    const engage = rosterEngage.value;
    const next = engage.some((item) => item.memberId === memberId)
      ? engage.filter((item) => item.memberId !== memberId)
      : [...engage, { memberId }];
    if (!path.value.sessionId) {
      draftEngage.value = next;
      return;
    }
    await saveLocalEngage(next);
  }

  async function setEngageLimit(memberId: string, field: "limitTokens" | "limitMoney", raw: string): Promise<void> {
    if (openServerRoom.value) {
      const value = Number(raw);
      const limit = Number.isFinite(value) && value > 0 ? value : undefined;
      const engage = serverEngage.value.map((item) =>
        item.memberId === memberId ? { ...item, [field]: limit } : item,
      );
      await persistServerEngage(engage);
      return;
    }
    if (!rosterEngageable.value || !canManageChannel()) return;
    const value = Number(raw);
    const limit = Number.isFinite(value) && value > 0 ? value : undefined;
    const engage = rosterEngage.value.map((item) =>
      item.memberId === memberId ? { ...item, [field]: limit } : item,
    );
    if (!path.value.sessionId) {
      draftEngage.value = engage;
      return;
    }
    await saveLocalEngage(engage);
  }

  async function setMemberRole(memberId: string, role: string): Promise<void> {
    if (openServerRoom.value) {
      const placeId = path.value.placeId;
      const server = placeId ? servers.value.find((item) => item.id === placeId) : undefined;
      if (!server || !canManageChannel()) return;
      const client = await clientFor(server);
      await client.patchPeopleRoomMember(openServerRoom.value.id, memberId, role);
      await refreshPeopleMemberships(openServerRoom.value.id);
      return;
    }
    const room = openChannelRoom.value;
    if (!room || !canManageChannel()) return;
    const existing = memberships.value.find((item) => item.memberId === memberId);
    const agent = agents.value.find((item) => item.id === memberId);
    await putMembership({
      id: existing?.id ?? newId("mem"),
      scope: "channel",
      scopeId: room.id,
      memberId,
      memberKind: existing?.memberKind ?? (agent ? contactKindOf(agent.protocol) : "person"),
      status: existing?.status ?? "member",
      role: role || undefined,
      canAddOwnModel: existing?.canAddOwnModel ?? false,
      name: existing?.name,
    });
    await loadMemberships();
  }

  return {
    memberships,
    draftEngage,
    roomModelIds,
    mentionPeople,
    refreshPeopleMemberships,
    loadMemberships,
    openChannelRoom,
    openServerRoom,
    rosterEngageable,
    rosterEngage,
    rosterCapTokens,
    rosterCapMoney,
    rosterChannel,
    ownModels,
    rosterRows,
    channelGate,
    channelWorkflow,
    channelRoleMembers,
    channelProject,
    canDelegateRole,
    addChannelPerson,
    addOwnModel,
    saveLocalEngage,
    toggleEngage,
    setEngageLimit,
    setMemberRole,
  };
}
