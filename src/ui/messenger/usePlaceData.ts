/**
 * Данные места: серверы, проекты, комнаты, люди и права на этом месте.
 *
 * Локальное берётся из базы, остальное спрашивается у сервера выбранного
 * места. Ответ, пришедший после смены места, не применяется.
 */
import { computed, ref, watch, type Ref } from "vue";
import type { Membership } from "@/domain/messenger/member";
import type { ShellPath } from "@/domain/messenger/nav";
import { LOCAL_PLACE_ID } from "@/domain/messenger/place";
import type { Room } from "@/domain/messenger/room";
import { deviceActor } from "@/domain/messenger/roster";
import type { GenaServer } from "@/domain/session";
import type { TranslateFn } from "@/i18n/types";
import { sessions } from "@/lib/app/store";
import { clientFor, type ServerPeopleRoom, type ServerPerson } from "@/lib/server/gena-server";
import { listAllMemberships, listProjects, listRooms, listServers } from "@/storage/db";
import type { Project, Session } from "@/storage/types";
import type { MessageIndex } from "./useMessageIndex";

export interface PlaceDataDeps {
  path: Ref<ShellPath>;
  /** Место, выбранное фильтром списка. Пусто — все места. */
  filterPlaceId: Ref<string | null>;
  messages: MessageIndex;
  /** Сообщения обновились: пора пересчитать пометки строк. */
  onMessages: () => void;
  t: TranslateFn;
}

export function usePlaceData({ path, filterPlaceId, messages, onMessages, t }: PlaceDataDeps) {
  const servers = ref<GenaServer[]>([]);
  const projects = ref<Project[]>([]);
  const rooms = ref<Room[]>([]);
  /** Составы всех комнат — для фильтра списка. */
  const filterMemberships = ref<Membership[]>([]);

  /** Комнаты, люди и своя запись выбранного сервера. */
  const peopleRooms = ref<ServerPeopleRoom[]>([]);
  const placePeople = ref<ServerPerson[]>([]);
  const peopleSelf = ref<ServerPerson | null>(null);

  const workspaceServerId = ref("");
  const workspaceChecked = ref(false);

  function currentPlaceId(): string | null {
    if (path.value.level === "home") return filterPlaceId.value;
    return path.value.placeId;
  }

  const listPlaceId = computed(() => filterPlaceId.value ?? path.value.placeId);

  const peopleRoom = computed(() => {
    if (!path.value.roomId || path.value.placeId === LOCAL_PLACE_ID || path.value.level !== "room") return null;
    if (!peopleRooms.value.some((room) => room.id === path.value.roomId)) return null;
    return { placeId: path.value.placeId!, roomId: path.value.roomId };
  });

  const serverChannels = computed(() => peopleRooms.value.filter((room) => room.kind === "channel"));

  const serverPeopleRooms = computed(() =>
    peopleRooms.value.filter((room) => room.kind === "chat" || room.kind === "project" || room.kind === "dm"),
  );

  const placePeopleContacts = computed(() => {
    const selfId = peopleSelf.value?.id;
    return placePeople.value.filter((person) => person.id !== selfId);
  });

  const actor = computed(() => {
    const placeId = currentPlaceId();
    if (!placeId || placeId === LOCAL_PLACE_ID) return deviceActor({ placeIsLocal: true });
    const role = servers.value.find((server) => server.id === placeId)?.lastCheck?.role;
    return deviceActor({
      placeIsLocal: false,
      serverRole: role,
      peopleStatus: peopleSelf.value?.status,
      canAddOwnModel: peopleSelf.value?.canAddOwnModel,
    });
  });

  function actorOfPlace(placeId: string | null) {
    if (!placeId || placeId === LOCAL_PLACE_ID) return deviceActor({ placeIsLocal: true });
    const role = servers.value.find((server) => server.id === placeId)?.lastCheck?.role;
    const same = placeId === (path.value.level === "home" ? filterPlaceId.value : path.value.placeId);
    return deviceActor({
      placeIsLocal: false,
      serverRole: role,
      peopleStatus: same ? peopleSelf.value?.status : undefined,
      canAddOwnModel: same ? peopleSelf.value?.canAddOwnModel : undefined,
    });
  }

  function canManageChannel(): boolean {
    return actor.value.status === "owner" || actor.value.status === "admin";
  }

  function placeTitleOf(placeId: string): string {
    if (!placeId || placeId === LOCAL_PLACE_ID) return t("messenger.localPlace");
    return servers.value.find((server) => server.id === placeId)?.name || t("messenger.placeUnknown");
  }

  /** Комната сессии, а если своей нет — комната её проекта. */
  function storedRoom(session: Session): Room | undefined {
    const own = rooms.value.find((room) => room.sessionId === session.id);
    if (own) return own;
    if (!session.projectId) return undefined;
    return rooms.value.find((room) => room.kind === "project" && room.projectId === session.projectId);
  }

  function channelProjectIdOf(room: Room): string | null {
    if (room.projectId) return room.projectId;
    const session = room.sessionId ? sessions.value.find((item) => item.id === room.sessionId) : undefined;
    return session?.projectId ?? null;
  }

  async function loadPlacePeople(): Promise<void> {
    const placeId = currentPlaceId();
    if (!placeId || placeId === LOCAL_PLACE_ID) {
      placePeople.value = [];
      return;
    }
    const server = servers.value.find((item) => item.id === placeId);
    if (!server) {
      placePeople.value = [];
      return;
    }
    try {
      const client = await clientFor(server);
      const people = await client.listPeople();
      if (currentPlaceId() !== placeId) return;
      placePeople.value = people;
    } catch {
      if (currentPlaceId() === placeId) placePeople.value = [];
    }
  }

  async function loadPeopleSelf(): Promise<void> {
    const placeId = currentPlaceId();
    if (!placeId || placeId === LOCAL_PLACE_ID) {
      peopleSelf.value = null;
      return;
    }
    const server = servers.value.find((item) => item.id === placeId);
    if (!server) {
      peopleSelf.value = null;
      return;
    }
    try {
      const client = await clientFor(server);
      const [status, people] = await Promise.all([client.status(), client.listPeople()]);
      if (currentPlaceId() !== placeId) return;
      peopleSelf.value =
        status.role === "owner"
          ? people.find((person) => person.id === "person:owner") ?? null
          : people.find((person) => person.accessId && person.accessId === status.accessId) ?? null;
    } catch {
      if (currentPlaceId() === placeId) peopleSelf.value = null;
    }
  }

  async function loadPeopleRooms(): Promise<void> {
    const placeId = path.value.level === "home" ? filterPlaceId.value : path.value.placeId;
    if (!placeId || placeId === LOCAL_PLACE_ID) {
      peopleRooms.value = [];
      peopleSelf.value = null;
      placePeople.value = [];
      return;
    }
    void loadPeopleSelf();
    void loadPlacePeople();
    const server = servers.value.find((item) => item.id === placeId);
    if (!server) {
      peopleRooms.value = [];
      return;
    }
    try {
      const client = await clientFor(server);
      const rooms = await client.listPeopleRooms();
      const current = path.value.level === "home" ? filterPlaceId.value : path.value.placeId;
      if (current !== placeId) return;
      peopleRooms.value = rooms;
    } catch {
      const current = path.value.level === "home" ? filterPlaceId.value : path.value.placeId;
      if (current === placeId) peopleRooms.value = [];
    }
  }

  async function refreshWorkspaceServer(): Promise<void> {
    const placeId = path.value.placeId;
    workspaceChecked.value = false;
    const candidates = servers.value.filter((server) => !placeId || placeId === LOCAL_PLACE_ID || server.id === placeId);
    for (const server of candidates) {
      try {
        const info = await (await clientFor(server)).status();
        if (info.workspace) {
          workspaceServerId.value = server.id;
          workspaceChecked.value = true;
          return;
        }
      } catch {
        // Сервер без workspace или без связи пропускаем.
      }
    }
    workspaceServerId.value = "";
    workspaceChecked.value = true;
  }

  function refreshIndex(): Promise<void> {
    return messages.refresh(() => sessions.value);
  }

  /** Догнать сообщения после изменения списка диалогов или перед поиском. */
  async function refreshMessages(): Promise<void> {
    await refreshIndex();
    onMessages();
  }

  /** Перечитать места, проекты, комнаты и составы. Из сообщений — только изменившиеся. */
  async function reloadShell(): Promise<void> {
    const [nextServers, nextProjects, nextRooms] = await Promise.all([
      listServers(),
      listProjects(),
      listRooms(),
      refreshIndex(),
    ]);
    servers.value = nextServers;
    void refreshWorkspaceServer();
    projects.value = nextProjects;
    rooms.value = nextRooms;
    onMessages();
    filterMemberships.value = await listAllMemberships();
  }

  watch(
    () => path.value.placeId,
    () => {
      void refreshWorkspaceServer();
    },
  );

  return {
    servers,
    projects,
    rooms,
    filterMemberships,
    peopleRooms,
    placePeople,
    peopleSelf,
    workspaceServerId,
    workspaceChecked,
    currentPlaceId,
    listPlaceId,
    peopleRoom,
    serverChannels,
    serverPeopleRooms,
    placePeopleContacts,
    actor,
    actorOfPlace,
    canManageChannel,
    placeTitleOf,
    storedRoom,
    channelProjectIdOf,
    loadPlacePeople,
    loadPeopleSelf,
    loadPeopleRooms,
    refreshWorkspaceServer,
    refreshMessages,
    reloadShell,
  };
}

export type PlaceData = ReturnType<typeof usePlaceData>;
