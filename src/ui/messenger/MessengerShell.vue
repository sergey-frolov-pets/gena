<script setup lang="ts">
/**
 * Оболочка мессенджера: последние, место, комната и крошки.
 * Лента и композер остаются в ChatView.
 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { hitFromServer, mergeSearchHits } from "@/application/server-search";
import { openServerSession } from "@/lib/server/server-sessions";
import ArtifactList from "@/components/ArtifactList.vue";
import { activeProjectId, activeSessionId, agents, clearMessages, createSession, loadAgents, loadSessions, messages, sessions, sessionsLoaded, setActiveProject, setActiveServer } from "@/lib/app/store";
import { projectScope } from "@/lib/project/project-scope";
import { listAllMessages, listMemberships, listProjects, listRooms, listServers, putMembership, putRoom, putSession } from "@/storage/db";
import { clientFor } from "@/lib/server/gena-server";
import type { ServerPeopleRoom, ServerPerson, ServerRoomEngage } from "@/lib/server/gena-server";
import { isServerProject } from "@/lib/app/artifacts";
import { colorOfProject } from "@/lib/project/project-color";
import { readModelPrices } from "@/domain/provider-account";
import { channelSpend, roomCapOf } from "@/domain/messenger/channel-gate";
import { isAutonomousRole } from "@/domain/messenger/autonomous";
import { newId } from "@/shared/id";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import type { Message, Project, Session } from "@/storage/types";
import type { GenaServer } from "@/domain/session";
import type { Room } from "@/domain/messenger/room";
import { roomOfSession } from "@/domain/messenger/room";
import type { Membership } from "@/domain/messenger/member";
import { recentFeed, type RecentRow } from "@/domain/messenger/recent";
import { SEARCH_SERVER_DEBOUNCE_MS, searchLocal, type SearchHit } from "@/domain/messenger/search";
import { HOME_PATH, openPlace, openRoom, shellBack, type ShellPath } from "@/domain/messenger/nav";
import { LOCAL_PLACE_ID, placeOfSession } from "@/domain/messenger/place";
import { placeIdOfProject } from "@/domain/messenger/place";
import { showsProjectPanels, tabsForRoom, type RoomTab } from "@/domain/messenger/room-shell";
import { buildRoster, contactKindOf, deviceActor, actorCanAddPerson } from "@/domain/messenger/roster";
import type { ArtifactSource } from "@/domain/artifact";
import { useLocale } from "@/i18n";
import InviteAccept from "./InviteAccept.vue";
import InviteIssue from "./InviteIssue.vue";
import GitArtifact from "./GitArtifact.vue";
import RoomFiles from "./RoomFiles.vue";
import AgentWorkspace from "./AgentWorkspace.vue";
import RoomRoster from "./RoomRoster.vue";

const { t } = useLocale();

const NARROW_QUERY = "(max-width: 720px)";

const path = ref<ShellPath>({ ...HOME_PATH });
const narrow = ref(false);
const servers = ref<GenaServer[]>([]);
const projects = ref<Project[]>([]);
const rooms = ref<Room[]>([]);
const allMessages = ref<Message[]>([]);
const memberships = ref<Membership[]>([]);
const query = ref("");
const remoteHits = ref<SearchHit[]>([]);
const focusMessageId = ref<string | null>(null);
const focusRemoteId = ref<string | null>(null);
let searchTimer: ReturnType<typeof setTimeout> | null = null;
const startNew = ref(false);
const preferAgentId = ref<string | null>(null);
const chatInstance = ref(0);
const roomTab = ref<RoomTab>("chat");
const workspaceServerId = ref("");
const rosterOpen = ref(false);
const placesOpen = ref(false);
const settingsProjectId = ref<string | null>(null);
const projectSettingsRequest = ref(0);
const canManageProject = ref(true);
const channelForm = ref(false);
const channelTitle = ref("");
const channelPicked = ref<string[]>([]);
const channelCapTokens = ref(0);
const channelCapMoney = ref(0);
const channelError = ref("");
const inviteOpen = ref(false);
const issueOpen = ref(false);
const roomForm = ref(false);
const gitPath = ref("");
const placePeople = ref<ServerPerson[]>([]);
const serverEngage = ref<ServerRoomEngage[]>([]);
const serverCapTokens = ref(0);
const serverCapMoney = ref(0);
const PEOPLE_ROOM_TAG_PREFIX = "people-room:";
const PEOPLE_ROOM_FALLBACK_AGENT = "people";
const peopleRooms = ref<ServerPeopleRoom[]>([]);
const roomModelIds = ref<string[] | null>(null);
const localPersonNote = ref(false);
const peopleSelf = ref<ServerPerson | null>(null);
const peopleRoom = computed(() => {
  if (!path.value.roomId || path.value.placeId === LOCAL_PLACE_ID || path.value.level !== "room") return null;
  if (!peopleRooms.value.some((room) => room.id === path.value.roomId)) return null;
  return { placeId: path.value.placeId!, roomId: path.value.roomId };
});
const mentionPeople = computed(() =>
  memberships.value
    .filter((item) => item.memberKind === "person")
    .map((item) => ({ id: item.memberId, name: item.name || item.memberId })),
);

function peopleRoomTag(roomId: string): string {
  return `${PEOPLE_ROOM_TAG_PREFIX}${roomId}`;
}

async function loadPlacePeople(): Promise<void> {
  const placeId = path.value.placeId;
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
    if (path.value.placeId !== placeId) return;
    placePeople.value = people;
  } catch {
    if (path.value.placeId === placeId) placePeople.value = [];
  }
}

async function loadPeopleSelf(): Promise<void> {
  const placeId = path.value.placeId;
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
    if (path.value.placeId !== placeId) return;
    peopleSelf.value =
      status.role === "owner"
        ? people.find((person) => person.id === "person:owner") ?? null
        : people.find((person) => person.accessId && person.accessId === status.accessId) ?? null;
  } catch {
    if (path.value.placeId === placeId) peopleSelf.value = null;
  }
}

async function loadPeopleRooms(): Promise<void> {
  const placeId = path.value.placeId;
  if (!placeId || placeId === LOCAL_PLACE_ID || path.value.level === "home") {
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
    if (path.value.placeId !== placeId) return;
    peopleRooms.value = rooms;
  } catch {
    if (path.value.placeId === placeId) peopleRooms.value = [];
  }
}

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

let narrowQuery: MediaQueryList | null = null;

function syncNarrow(): void {
  narrow.value = narrowQuery?.matches ?? false;
}

async function refreshWorkspaceServer(): Promise<void> {
  const placeId = path.value.placeId;
  const candidates = servers.value.filter((server) => !placeId || placeId === LOCAL_PLACE_ID || server.id === placeId);
  for (const server of candidates) {
    try {
      const info = await (await clientFor(server)).status();
      if (info.workspace) {
        workspaceServerId.value = server.id;
        return;
      }
    } catch {
      // Сервер без workspace или без связи пропускаем.
    }
  }
  workspaceServerId.value = "";
}

async function reloadShell(): Promise<void> {
  const [nextServers, nextProjects, nextRooms, nextMessages] = await Promise.all([
    listServers(),
    listProjects(),
    listRooms(),
    listAllMessages(),
  ]);
  servers.value = nextServers;
  void refreshWorkspaceServer();
  projects.value = nextProjects;
  rooms.value = nextRooms;
  allMessages.value = nextMessages;
}

onMounted(() => {
  if (typeof window.matchMedia === "function") {
    narrowQuery = window.matchMedia(NARROW_QUERY);
    syncNarrow();
    narrowQuery.addEventListener("change", syncNarrow);
  }
  void reloadShell().then(() => refreshWorkspaceServer());
});

onUnmounted(() => {
  narrowQuery?.removeEventListener("change", syncNarrow);
  if (searchTimer) clearTimeout(searchTimer);
});

watch(
  () => path.value.placeId,
  () => {
    void refreshWorkspaceServer();
  },
);

watch(sessionsLoaded, (loaded) => {
  if (loaded) void reloadShell();
});

const feed = computed(() =>
  recentFeed(sessions.value, rooms.value, servers.value, t("messenger.localPlace")),
);

function withRemote(hit: SearchHit): SearchHit {
  const session = sessions.value.find((item) => item.id === hit.sessionId);
  if (!session) return hit;
  const message = hit.messageId ? allMessages.value.find((item) => item.id === hit.messageId) : undefined;
  return {
    ...hit,
    placeId: session.serverRef,
    remoteSessionId: session.serverId,
    remoteMessageId: message?.remoteId,
  };
}

const hits = computed(() =>
  mergeSearchHits(searchLocal(sessions.value, allMessages.value, query.value).map(withRemote), remoteHits.value),
);

async function loadServerHits(needle: string): Promise<void> {
  const found: SearchHit[] = [];
  for (const server of servers.value) {
    try {
      const client = await clientFor(server);
      const payload = await client.search(needle);
      for (const hit of payload.hits) found.push(hitFromServer(server.id, hit, sessions.value));
    } catch {
      // Сервер без поиска не должен прятать локальные совпадения.
    }
  }
  if (query.value.trim() !== needle) return;
  remoteHits.value = found;
}

watch(query, (value) => {
  remoteHits.value = [];
  if (searchTimer) clearTimeout(searchTimer);
  const needle = value.trim();
  if (!needle) return;
  void listAllMessages().then((rows) => {
    if (query.value.trim() === needle) allMessages.value = rows;
  });
  searchTimer = setTimeout(() => void loadServerHits(needle), SEARCH_SERVER_DEBOUNCE_MS);
});

const placeTitle = computed(() => {
  const id = path.value.placeId;
  if (!id || id === LOCAL_PLACE_ID) return t("messenger.localPlace");
  return servers.value.find((server) => server.id === id)?.name || t("messenger.placeUnknown");
});

const crumbPath = computed(() => {
  if (path.value.level === "home") return t("messenger.recent");
  if (path.value.level === "place") return placeTitle.value;
  return `${placeTitle.value} / ${path.value.roomTitle}`;
});

const placeKind = computed(() => {
  if (path.value.level === "home" || !path.value.placeId || path.value.placeId === LOCAL_PLACE_ID) {
    return path.value.level === "home" ? "home" : "local";
  }
  return "server";
});

const placeChannels = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  return rooms.value.filter((room) => room.kind === "channel" && room.placeId === placeId);
});

const serverChannels = computed(() => peopleRooms.value.filter((room) => room.kind === "channel"));
const serverPeopleRooms = computed(() =>
  peopleRooms.value.filter((room) => room.kind === "chat" || room.kind === "project" || room.kind === "dm"),
);
const placePeopleContacts = computed(() => {
  const selfId = peopleSelf.value?.id;
  return placePeople.value.filter((person) => person.id !== selfId);
});
const canIssue = computed(() => actor.value.status === "owner" || actor.value.status === "admin");
const canCreatePeopleRoom = computed(
  () => path.value.placeId !== LOCAL_PLACE_ID && path.value.level === "place" && canManageChannel(),
);

const placeSessions = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  const channelSessions = new Set(
    placeChannels.value.map((room) => room.sessionId).filter((id): id is string => Boolean(id)),
  );
  return sessions.value.filter(
    (session) => sessionPlaceId(session) === placeId && !channelSessions.has(session.id),
  );
});

const placeProjects = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  return projects.value.filter((project) => placeIdOfProject(project) === placeId);
});

const canCreateChannel = computed(() => {
  if (path.value.placeId === LOCAL_PLACE_ID) return true;
  return path.value.level === "place" && (actor.value.status === "owner" || actor.value.status === "admin");
});

const projectPanels = computed(() => showsProjectPanels(path.value.roomKind));
const agentWorkspace = computed(
  () => Boolean(workspaceServerId.value) && !peopleRoom.value && (path.value.roomKind === "chat" || path.value.roomKind === "quick"),
);
const roomTabs = computed(() => tabsForRoom(path.value.roomKind, agentWorkspace.value));
const openProject = computed(() => {
  const id = path.value.projectId;
  if (!id) return null;
  return projects.value.find((project) => project.id === id) ?? null;
});

const actor = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId || placeId === LOCAL_PLACE_ID) return deviceActor({ placeIsLocal: true });
  const role = servers.value.find((server) => server.id === placeId)?.lastCheck?.role;
  return deviceActor({
    placeIsLocal: false,
    serverRole: role,
    peopleStatus: peopleSelf.value?.status,
    canAddOwnModel: peopleSelf.value?.canAddOwnModel,
  });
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

const rosterSheet = computed(() => rosterOpen.value && narrow.value && path.value.level !== "home");
const showList = computed(() => {
  if (rosterSheet.value) return false;
  return !narrow.value || path.value.level !== "room";
});
const showRoom = computed(() => path.value.level === "room" && !rosterSheet.value);
const showChat = computed(() => showRoom.value && (roomTabs.value.length === 1 || roomTab.value === "chat"));
const showRoster = computed(() => rosterOpen.value && path.value.level !== "home");

function sessionPlaceId(session: Session): string | null {
  const place = placeOfSession(session);
  if (place.kind === "local") return LOCAL_PLACE_ID;
  return place.placeId;
}

function projectOfId(projectId: string | null | undefined): Project | undefined {
  if (!projectId) return undefined;
  return projects.value.find((project) => project.id === projectId);
}

function rowProject(row: RecentRow): Project | undefined {
  const fromRoom = projectOfId(row.room.projectId);
  if (fromRoom) return fromRoom;
  const session = sessions.value.find((item) => item.id === row.id);
  return projectOfId(session?.projectId);
}

function editProject(project: Project): void {
  openProjectRoom(project);
  settingsProjectId.value = project.id;
  projectSettingsRequest.value += 1;
}

function rowMeta(row: RecentRow): string {
  if (row.place.kind === "local") return t("messenger.localPlace");
  if (!row.place.placeId) return t("messenger.placeUnknown");
  return servers.value.find((server) => server.id === row.place.placeId)?.name || t("messenger.placeUnknown");
}

function storedRoom(session: Session): Room | undefined {
  return rooms.value.find((room) => {
    if (room.sessionId && room.sessionId === session.id) return true;
    return Boolean(session.projectId && room.kind === "project" && room.projectId === session.projectId);
  });
}

function resetRoomChrome(): void {
  roomTab.value = "chat";
  rosterOpen.value = false;
}

function goBack(): void {
  if (rosterOpen.value && narrow.value) {
    rosterOpen.value = false;
    return;
  }
  inviteOpen.value = false;
  issueOpen.value = false;
  gitPath.value = "";
  localPersonNote.value = false;
  roomModelIds.value = null;
  path.value = shellBack(path.value);
  startNew.value = false;
  preferAgentId.value = null;
  resetRoomChrome();
  clearMessages();
  void reloadShell();
}

function choosePlace(placeId: string): void {
  path.value = openPlace(placeId);
  inviteOpen.value = false;
  issueOpen.value = false;
  gitPath.value = "";
  localPersonNote.value = false;
  roomModelIds.value = null;
  query.value = "";
  resetRoomChrome();
  void reloadShell().then(() => loadPeopleRooms());
  void loadPeopleSelf();
  void loadMemberships();
}

async function loadMemberships(): Promise<void> {
  const placeId = path.value.placeId;
  if (!placeId || path.value.level === "home") {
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

function chooseSession(session: Session): void {
  focusMessageId.value = null;
  focusRemoteId.value = null;
  const placeId = sessionPlaceId(session) ?? LOCAL_PLACE_ID;
  const room = roomOfSession(session, storedRoom(session));
  const project = room.projectId
    ? projects.value.find((item) => item.id === room.projectId)
    : undefined;
  setActiveServer(session.serverRef ?? null);
  setActiveProject(room.projectId);
  localPersonNote.value = false;
  roomModelIds.value = null;
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  resetRoomChrome();
  const stored = storedRoom(session);
  const title =
    room.kind === "project"
      ? project?.name || session.title || t("messenger.untitled")
      : room.kind === "channel"
        ? stored?.title || session.title || t("messenger.untitled")
        : session.title || t("messenger.untitled");
  path.value = openRoom(placeId, session.id, title, {
    kind: room.kind,
    projectId: room.projectId,
    roomId: room.id,
  });
  void loadMemberships();
  if (room.kind === "channel") void reloadShell();
}

function chooseRow(row: RecentRow): void {
  if (row.kind === "channel") {
    const room = rooms.value.find((item) => item.id === row.id);
    if (room) void openChannel(room);
    return;
  }
  const session = sessions.value.find((item) => item.id === row.id);
  if (session) chooseSession(session);
}

async function chooseHit(hit: SearchHit): Promise<void> {
  if (hit.peopleRoomId && hit.placeId) {
    path.value = openPlace(hit.placeId);
    await reloadShell();
    await loadPeopleRooms();
    let room = peopleRooms.value.find((item) => item.id === hit.peopleRoomId);
    if (!room) {
      const server = servers.value.find((item) => item.id === hit.placeId);
      if (!server) return;
      try {
        const client = await clientFor(server);
        const payload = await client.getPeopleRoom(hit.peopleRoomId);
        room = payload.room;
      } catch {
        return;
      }
    }
    focusMessageId.value = null;
    focusRemoteId.value = hit.remoteMessageId ?? null;
    await openPeopleRoom(room);
    focusRemoteId.value = hit.remoteMessageId ?? null;
    return;
  }
  let session = sessions.value.find((item) => item.id === hit.sessionId);
  if (!session && hit.remoteSessionId && hit.placeId) {
    try {
      session = await openServerSession(hit.placeId, hit.remoteSessionId, agents.value[0]?.id ?? "");
      await loadSessions();
    } catch {
      return;
    }
  }
  if (!session) return;
  const localId =
    hit.messageId && allMessages.value.some((item) => item.id === hit.messageId)
      ? hit.messageId
      : hit.remoteMessageId
        ? allMessages.value.find((item) => item.sessionId === session.id && item.remoteId === hit.remoteMessageId)?.id ?? null
        : null;
  chooseSession(session);
  focusMessageId.value = localId;
  focusRemoteId.value = hit.remoteMessageId ?? null;
}

function openProjectRoom(project: Project): void {
  const session = placeSessions.value
    .filter((item) => item.projectId === project.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (session) {
    chooseSession(session);
    return;
  }
  startChat(agents.value[0]?.id ?? null, project.id);
}

function startChat(agentId: string | null, projectId: string | null = null): void {
  const placeId = path.value.placeId ?? LOCAL_PLACE_ID;
  setActiveServer(placeId === LOCAL_PLACE_ID ? null : placeId);
  setActiveProject(projectId);
  localPersonNote.value = false;
  roomModelIds.value = null;
  startNew.value = true;
  preferAgentId.value = agentId;
  chatInstance.value += 1;
  resetRoomChrome();
  const project = projectId ? projects.value.find((item) => item.id === projectId) : undefined;
  const title = project?.name || t("messenger.newChat");
  path.value = openRoom(placeId, null, title, {
    kind: projectId ? "project" : "quick",
    projectId,
  });
  void loadMemberships();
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

const rosterEngage = computed(() => openChannelRoom.value?.engage ?? serverEngage.value);
const rosterCapTokens = computed(() => openChannelRoom.value?.capTokens ?? serverCapTokens.value);
const rosterCapMoney = computed(() => openChannelRoom.value?.capMoney ?? serverCapMoney.value);
const rosterChannel = computed(() => path.value.roomKind === "channel" || Boolean(openServerRoom.value));
const ownModels = computed(() => {
  const present = new Set(roomModelIds.value ?? []);
  return agents.value
    .filter((agent) => !present.has(agent.id))
    .map((agent) => ({ id: agent.id, name: agent.name }));
});

function channelMessages(sessionId: string): Message[] {
  if (activeSessionId.value === sessionId) {
    const live = messages.value.filter((item) => item.sessionId === sessionId);
    if (live.length > 0) return live;
  }
  return allMessages.value.filter((item) => item.sessionId === sessionId);
}

const channelGate = computed(() => {
  const local = openChannelRoom.value;
  const remote = openServerRoom.value;
  const room = local
    ? local
    : remote
      ? {
          engage: serverEngage.value,
          capTokens: serverCapTokens.value,
          capMoney: serverCapMoney.value,
        }
      : null;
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

async function openPeopleRoom(room: ServerPeopleRoom): Promise<void> {
  const placeId = path.value.placeId;
  if (!placeId || placeId === LOCAL_PLACE_ID) return;
  const tag = peopleRoomTag(room.id);
  let session = sessions.value.find((item) => item.tags?.includes(tag) && item.serverRef === placeId);
  if (!session) {
    session = await createSession(agents.value[0]?.id ?? PEOPLE_ROOM_FALLBACK_AGENT, room.title);
    session.tags = [tag];
    session.serverRef = placeId;
    await putSession(session);
    await loadSessions();
  }
  setActiveServer(placeId);
  setActiveProject(null);
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  localPersonNote.value = false;
  resetRoomChrome();
  path.value = openRoom(placeId, session.id, room.title, {
    kind: room.kind === "channel" ? "channel" : "chat",
    roomId: room.id,
  });
  await refreshPeopleMemberships(room.id);
}

async function openServerPerson(personId: string, name: string): Promise<void> {
  const placeId = path.value.placeId;
  if (!placeId || placeId === LOCAL_PLACE_ID) {
    openLocalPerson(name);
    return;
  }
  const server = servers.value.find((item) => item.id === placeId);
  if (!server) return;
  try {
    const client = await clientFor(server);
    const room = await client.createPeopleRoom({
      kind: "dm",
      title: name,
      memberIds: [personId],
    });
    await loadPeopleRooms();
    await openPeopleRoom(room);
  } catch {
    channelError.value = t("messenger.peopleSendFailed");
  }
}

function openLocalPerson(name: string): void {
  if (path.value.placeId !== LOCAL_PLACE_ID) return;
  localPersonNote.value = true;
  roomModelIds.value = null;
  startNew.value = false;
  chatInstance.value += 1;
  resetRoomChrome();
  path.value = openRoom(LOCAL_PLACE_ID, null, name, { kind: "chat" });
}

async function openChannel(room: Room): Promise<void> {
  const session = room.sessionId
    ? sessions.value.find((item) => item.id === room.sessionId)
    : undefined;
  if (!session) return;
  setActiveServer(room.placeId === LOCAL_PLACE_ID ? null : room.placeId);
  setActiveProject(null);
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  localPersonNote.value = false;
  roomModelIds.value = null;
  resetRoomChrome();
  path.value = openRoom(room.placeId, session.id, room.title, {
    kind: "channel",
    roomId: room.id,
  });
  void loadMemberships();
  void reloadShell();
}

function toggleChannelAgent(agentId: string): void {
  channelPicked.value = channelPicked.value.includes(agentId)
    ? channelPicked.value.filter((id) => id !== agentId)
    : [...channelPicked.value, agentId];
}

function canManageChannel(): boolean {
  return actor.value.status === "owner" || actor.value.status === "admin";
}

async function createServerRoom(kind: "channel" | "chat"): Promise<void> {
  const placeId = path.value.placeId;
  if (!placeId || placeId === LOCAL_PLACE_ID || !canManageChannel()) return;
  const title = channelTitle.value.trim();
  const picked = channelPicked.value.filter((id) => agents.value.some((agent) => agent.id === id));
  if (!title || picked.length === 0) {
    channelError.value = t("messenger.channelNeedAgent");
    return;
  }
  const server = servers.value.find((item) => item.id === placeId);
  if (!server) return;
  try {
    const client = await clientFor(server);
    const room = await client.createPeopleRoom({ kind, title });
    for (const id of picked) {
      const agent = agents.value.find((item) => item.id === id);
      if (agent) await client.addPeopleRoomModel(room.id, agent.id, agent.name);
    }
    await client.patchPeopleRoom(room.id, {
      engage: picked.map((memberId) => ({ memberId })),
      capTokens: channelCapTokens.value > 0 ? channelCapTokens.value : 0,
      capMoney: channelCapMoney.value > 0 ? channelCapMoney.value : 0,
    });
    channelForm.value = false;
    roomForm.value = false;
    channelTitle.value = "";
    channelPicked.value = [];
    channelCapTokens.value = 0;
    channelCapMoney.value = 0;
    channelError.value = "";
    await loadPeopleRooms();
    const saved = peopleRooms.value.find((item) => item.id === room.id) ?? room;
    await openPeopleRoom(saved);
  } catch (err) {
    channelError.value = err instanceof Error ? err.message : String(err);
  }
}

async function createLocalChannel(): Promise<void> {
  if (!canCreateChannel.value) return;
  if (path.value.placeId && path.value.placeId !== LOCAL_PLACE_ID) {
    await createServerRoom(roomForm.value ? "chat" : "channel");
    return;
  }
  const title = channelTitle.value.trim();
  const picked = channelPicked.value.filter((id) => agents.value.some((agent) => agent.id === id));
  if (!title || picked.length === 0) {
    channelError.value = t("messenger.channelNeedAgent");
    return;
  }
  const placeId = path.value.placeId ?? LOCAL_PLACE_ID;
  const session = await createSession(picked[0]!, title);
  const now = Date.now();
  const room: Room = {
    id: newId("channel"),
    placeId,
    kind: "channel",
    title,
    sessionId: session.id,
    engage: picked.map((memberId) => ({ memberId })),
    capTokens: channelCapTokens.value > 0 ? channelCapTokens.value : undefined,
    capMoney: channelCapMoney.value > 0 ? channelCapMoney.value : undefined,
    createdAt: now,
    updatedAt: now,
  };
  await putRoom(room);
  await putMembership({
    id: newId("mem"),
    scope: "channel",
    scopeId: room.id,
    memberId: LOCAL_PERSON_ID,
    memberKind: "person",
    status: "owner",
    canAddOwnModel: true,
    name: t("messenger.you"),
  });
  channelForm.value = false;
  channelTitle.value = "";
  channelPicked.value = [];
  channelCapTokens.value = 0;
  channelCapMoney.value = 0;
  channelError.value = "";
  await reloadShell();
  await openChannel(room);
}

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
      channelError.value = err instanceof Error ? err.message : String(err);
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
    channelError.value = err instanceof Error ? err.message : String(err);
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

async function toggleEngage(memberId: string): Promise<void> {
  if (openServerRoom.value) {
    const engage = serverEngage.value;
    const next = engage.some((item) => item.memberId === memberId)
      ? engage.filter((item) => item.memberId !== memberId)
      : [...engage, { memberId }];
    await persistServerEngage(next);
    return;
  }
  const room = openChannelRoom.value;
  if (!room || !canManageChannel()) return;
  const engage = room.engage ?? [];
  const next = engage.some((item) => item.memberId === memberId)
    ? engage.filter((item) => item.memberId !== memberId)
    : [...engage, { memberId }];
  const updated = { ...room, engage: next, updatedAt: Date.now() };
  await putRoom(updated);
  rooms.value = rooms.value.map((item) => (item.id === updated.id ? updated : item));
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
  const room = openChannelRoom.value;
  if (!room || !canManageChannel()) return;
  const value = Number(raw);
  const limit = Number.isFinite(value) && value > 0 ? value : undefined;
  const engage = (room.engage ?? []).map((item) =>
    item.memberId === memberId ? { ...item, [field]: limit } : item,
  );
  const updated = { ...room, engage, updatedAt: Date.now() };
  await putRoom(updated);
  rooms.value = rooms.value.map((item) => (item.id === updated.id ? updated : item));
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

function openArtifactSource(target: ArtifactSource): void {
  const session = target.sessionId
    ? sessions.value.find((item) => item.id === target.sessionId)
    : undefined;
  if (!session) return;
  roomTab.value = "chat";
  chooseSession(session);
}

const chatKey = computed(() => `chat:${chatInstance.value}`);
const projectChrome = computed(() => projectPanels.value);

function syncOpenSession(): void {
  const id = activeSessionId.value;
  if (!id || path.value.level !== "room") return;
  const session = sessions.value.find((item) => item.id === id);
  if (!session) return;
  if (path.value.roomId && peopleRooms.value.some((room) => room.id === path.value.roomId)) {
    if (path.value.sessionId !== id) path.value = { ...path.value, sessionId: id };
    return;
  }
  const room = roomOfSession(session, storedRoom(session));
  const kind = path.value.roomKind === "quick" && !session.projectId ? "quick" : room.kind;
  const project = room.projectId
    ? projects.value.find((item) => item.id === room.projectId)
    : undefined;
  if (room.projectId && !project) void reloadShell();
  const roomTitle =
    kind === "project"
      ? project?.name || path.value.roomTitle || session.title || t("messenger.untitled")
      : kind === "channel"
        ? path.value.roomTitle || session.title || t("messenger.untitled")
        : session.title || t("messenger.untitled");
  if (
    path.value.sessionId === id &&
    path.value.roomKind === kind &&
    path.value.projectId === room.projectId &&
    path.value.roomId === room.id &&
    path.value.roomTitle === roomTitle
  ) {
    return;
  }
  path.value = {
    ...path.value,
    sessionId: id,
    roomKind: kind,
    projectId: room.projectId,
    roomId: room.id,
    roomTitle,
  };
}

watch([activeSessionId, sessions], () => {
  syncOpenSession();
  if (path.value.roomKind === "channel") void reloadShell();
}, { deep: true });

watch(projects, () => {
  syncOpenSession();
});

watch(activeProjectId, (id) => {
  if (!id || path.value.level !== "room") return;
  if (path.value.roomKind === "project" && path.value.projectId === id) return;
  void reloadShell().then(() => {
    if (path.value.level !== "room" || activeProjectId.value !== id) return;
    const project = projects.value.find((item) => item.id === id);
    path.value = {
      ...path.value,
      roomKind: "project",
      projectId: id,
      roomTitle: project?.name || path.value.roomTitle,
    };
  });
});

watch(
  () => openProject.value?.id ?? "",
  (id) => {
    if (!id || !openProject.value) {
      canManageProject.value = true;
      return;
    }
    void projectScope().then((scope) => {
      canManageProject.value = scope.manage;
    });
  },
);

function tabLabel(tab: RoomTab): string {
  if (tab === "artifacts") return t("messenger.tabArtifacts");
  if (tab === "files") return t("messenger.tabFiles");
  return t("messenger.tabChat");
}

function toggleRoster(): void {
  rosterOpen.value = !rosterOpen.value;
  if (rosterOpen.value) void loadMemberships();
}

function placeTitleOf(placeId: string): string {
  if (!placeId || placeId === LOCAL_PLACE_ID) return t("messenger.localPlace");
  return servers.value.find((server) => server.id === placeId)?.name || t("messenger.placeUnknown");
}

async function onInviteAccepted(): Promise<void> {
  inviteOpen.value = false;
  await loadAgents();
  await loadMemberships();
}
</script>

<template>
  <section
    class="messenger"
    :class="`messenger--${placeKind}`"
    :data-level="path.level"
    :data-room="path.roomKind ?? ''"
  >
    <header class="messenger__crumbs">
      <button
        v-if="path.level !== 'home'"
        type="button"
        class="messenger__back"
        :aria-label="t('messenger.back')"
        @click="goBack"
      >
        ←
      </button>
      <strong class="messenger__path">{{ crumbPath }}</strong>
      <button
        v-if="path.level !== 'home'"
        type="button"
        class="messenger__roster"
        :aria-pressed="rosterOpen"
        @click="toggleRoster"
      >
        {{ t("messenger.roster") }}
      </button>
    </header>

    <div
      v-if="showRoom && roomTabs.length > 1"
      class="messenger__tabs"
      role="tablist"
    >
      <button
        v-for="tab in roomTabs"
        :key="tab"
        type="button"
        class="messenger__tab"
        role="tab"
        :aria-selected="roomTab === tab"
        :class="{ 'is-on': roomTab === tab }"
        @click="roomTab = tab"
      >
        {{ tabLabel(tab) }}
      </button>
    </div>

    <div class="messenger__body" :class="{ 'messenger__body--split': !narrow }">
      <div v-if="showList" class="messenger__list">
        <template v-if="path.level === 'home'">
          <label class="messenger__search">
            <span class="messenger__label">{{ t("messenger.search") }}</span>
            <input v-model="query" type="search" :placeholder="t('messenger.search')" />
          </label>

          <template v-if="query.trim()">
            <p v-if="hits.length === 0" class="messenger__empty">{{ t("messenger.searchEmpty") }}</p>
            <button
              v-for="hit in hits"
              :key="`${hit.sessionId}:${hit.messageId ?? 'title'}`"
              type="button"
              class="messenger__row"
              @click="chooseHit(hit)"
            >
              <span>{{ hit.snippet }}</span>
            </button>
          </template>

          <template v-else>
            <button
              type="button"
              class="messenger__fold"
              :aria-expanded="placesOpen"
              @click="placesOpen = !placesOpen"
            >
              <span>{{ t("messenger.places") }}</span>
              <span class="messenger__fold-mark" aria-hidden="true">{{ placesOpen ? "▾" : "▸" }}</span>
            </button>
            <template v-if="placesOpen">
              <button
                v-for="place in feed.places"
                :key="place.id"
                type="button"
                class="messenger__row messenger__row--nested"
                @click="choosePlace(place.id)"
              >
                <span>{{ place.title }}</span>
              </button>
            </template>

            <template v-if="feed.favorites.length > 0">
              <p class="messenger__label">{{ t("messenger.favorites") }}</p>
              <button
                v-for="row in feed.favorites"
                :key="`fav:${row.kind}:${row.id}`"
                type="button"
                class="messenger__row messenger__row--nested"
                @click="chooseRow(row)"
              >
                <span class="messenger__title">
                  <span
                    v-if="rowProject(row)"
                    class="messenger__dot"
                    :style="{ background: colorOfProject(rowProject(row)!) }"
                    aria-hidden="true"
                  />
                  {{ row.title || t("messenger.untitled") }}
                </span>
                <small>{{ rowMeta(row) }}</small>
              </button>
            </template>

            <p class="messenger__label">{{ t("messenger.recentChats") }}</p>
            <p v-if="feed.favorites.length === 0 && feed.recent.length === 0" class="messenger__empty">
              {{ t("messenger.emptyRecent") }}
            </p>
            <button
              v-for="row in feed.recent"
              :key="`recent:${row.kind}:${row.id}`"
              type="button"
              class="messenger__row messenger__row--nested"
              @click="chooseRow(row)"
            >
              <span class="messenger__title">
                <span
                  v-if="rowProject(row)"
                  class="messenger__dot"
                  :style="{ background: colorOfProject(rowProject(row)!) }"
                  aria-hidden="true"
                />
                {{ row.title || t("messenger.untitled") }}
              </span>
              <small>{{ rowMeta(row) }}</small>
            </button>
          </template>
        </template>

        <template v-else>
          <template v-if="path.level === 'place'">
            <button v-if="!inviteOpen" type="button" class="messenger__row messenger__row--nested" @click="inviteOpen = true; issueOpen = false">
              <span>{{ t("messenger.acceptInvite") }}</span>
            </button>
            <InviteAccept
              v-if="inviteOpen"
              :actor="actor"
              :place-title="placeTitleOf"
              @close="inviteOpen = false"
              @accepted="onInviteAccepted"
            />
            <button
              v-if="canIssue && !issueOpen"
              type="button"
              class="messenger__row messenger__row--nested"
              @click="issueOpen = true; inviteOpen = false"
            >
              <span>{{ t("messenger.issueInvite") }}</span>
            </button>
            <InviteIssue
              v-if="issueOpen"
              :actor="{ ...actor, memberId: peopleSelf?.id || undefined }"
              :place-id="path.placeId || ''"
              :channels="[...placeChannels, ...serverChannels].map((room) => ({ id: room.id, title: room.title }))"
              :chats="placeSessions.map((session) => ({ id: session.id, title: session.title || t('messenger.untitled') }))"
              :projects="placeProjects.map((project) => ({ id: project.id, title: project.name }))"
              :agents="agents"
              @close="issueOpen = false"
            />
          </template>

          <template v-if="path.level === 'place' && path.placeId !== LOCAL_PLACE_ID">
            <p class="messenger__label">{{ t("messenger.people") }}</p>
            <button
              v-for="person in placePeopleContacts"
              :key="person.id"
              type="button"
              class="messenger__row messenger__row--nested"
              @click="openServerPerson(person.id, person.name)"
            >
              <span>{{ person.name }}</span>
            </button>
          </template>

          <p class="messenger__label">{{ t("messenger.channels") }}</p>
          <button
            v-for="room in placeChannels"
            :key="room.id"
            type="button"
            class="messenger__row messenger__row--nested"
            @click="openChannel(room)"
          >
            <span>{{ room.title }}</span>
          </button>
          <button
            v-for="room in serverChannels"
            :key="room.id"
            type="button"
            class="messenger__row messenger__row--nested"
            @click="openPeopleRoom(room)"
          >
            <span>{{ room.title }}</span>
          </button>
          <button
            v-if="canCreateChannel"
            type="button"
            class="messenger__row messenger__row--nested"
            @click="roomForm = false; channelForm = !channelForm"
          >
            <span>{{ t("messenger.newChannel") }}</span>
          </button>

          <template v-if="path.level === 'place' && path.placeId !== LOCAL_PLACE_ID">
            <p class="messenger__label">{{ t("messenger.peopleRooms") }}</p>
            <button
              v-for="room in serverPeopleRooms"
              :key="room.id"
              type="button"
              class="messenger__row messenger__row--nested"
              @click="openPeopleRoom(room)"
            >
              <span>{{ room.title }}</span>
            </button>
            <button
              v-if="canCreatePeopleRoom"
              type="button"
              class="messenger__row messenger__row--nested"
              @click="roomForm = true; channelForm = true"
            >
              <span>{{ t("messenger.newRoom") }}</span>
            </button>
          </template>

          <form
            v-if="(canCreateChannel || canCreatePeopleRoom) && channelForm"
            class="messenger__form"
            @submit.prevent="createLocalChannel"
          >
            <input
              v-model="channelTitle"
              type="text"
              :placeholder="roomForm ? t('messenger.roomTitle') : t('messenger.channelTitle')"
            />
            <label v-for="agent in agents" :key="agent.id" class="messenger__check">
              <input
                type="checkbox"
                :checked="channelPicked.includes(agent.id)"
                @change="toggleChannelAgent(agent.id)"
              />
              <span>{{ agent.name }}</span>
            </label>
            <input v-model.number="channelCapTokens" type="number" min="0" :placeholder="t('messenger.capTokens')" />
            <input v-model.number="channelCapMoney" type="number" min="0" step="0.01" :placeholder="t('messenger.capMoney')" />
            <p v-if="channelError" class="messenger__empty">{{ channelError }}</p>
            <button type="submit" class="messenger__row">
              {{ roomForm ? t("messenger.roomCreate") : t("messenger.channelCreate") }}
            </button>
          </form>

          <p class="messenger__label">{{ t("messenger.projects") }}</p>
          <div v-for="project in placeProjects" :key="project.id" class="messenger__project">
            <button
              type="button"
              class="messenger__row messenger__row--nested"
              @click="openProjectRoom(project)"
            >
              <span class="messenger__title">
                <span
                  class="messenger__dot"
                  :style="{ background: colorOfProject(project) }"
                  aria-hidden="true"
                />
                {{ project.name }}
              </span>
            </button>
            <button
              type="button"
              class="messenger__project-edit"
              :aria-label="t('project.editTitle')"
              @click="editProject(project)"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 20h4l10-10-4-4L4 16v4z" />
              </svg>
            </button>
          </div>

          <p class="messenger__label">{{ t("messenger.chats") }}</p>
          <button
            v-for="session in placeSessions"
            :key="session.id"
            type="button"
            class="messenger__row messenger__row--nested"
            :class="{ 'is-on': session.id === path.sessionId }"
            @click="chooseSession(session)"
          >
            <span class="messenger__title">
              <span
                v-if="projectOfId(session.projectId)"
                class="messenger__dot"
                :style="{ background: colorOfProject(projectOfId(session.projectId)!) }"
                aria-hidden="true"
              />
              {{ session.title || t("messenger.untitled") }}
            </span>
          </button>

          <p class="messenger__label">{{ t("messenger.contacts") }}</p>
          <button
            v-for="agent in agents"
            :key="agent.id"
            type="button"
            class="messenger__row messenger__row--nested"
            @click="startChat(agent.id)"
          >
            <span>{{ agent.name }}</span>
          </button>
        </template>
      </div>

      <div v-if="rosterSheet" class="messenger__sheet">
        <RoomRoster
          :rows="rosterRows"
          :can-add-person="actorCanAddPerson(actor)"
          :channel="rosterChannel"
          :engage-ids="rosterEngage.map((item) => item.memberId)"
          :engage="rosterEngage"
          :room-cap-tokens="rosterCapTokens"
          :room-cap-money="rosterCapMoney"
          :can-manage="actor.status === 'owner' || actor.status === 'admin'"
          :local-people="path.placeId === LOCAL_PLACE_ID"
          :server-people="path.placeId !== LOCAL_PLACE_ID"
          :can-add-own-model="Boolean(openServerRoom && actor.canAddOwnModel)"
          :own-models="ownModels"
          :need-access="path.placeId !== LOCAL_PLACE_ID"
          @close="rosterOpen = false"
          @add-person="addChannelPerson"
          @open-person="openServerPerson"
          @toggle-engage="toggleEngage"
          @set-role="setMemberRole"
          @set-limit="setEngageLimit"
          @add-own-model="addOwnModel"
        />
      </div>

      <div v-else-if="showRoom" class="messenger__main">
        <p v-if="localPersonNote" class="messenger__empty">{{ t("messenger.peopleLocalOnly") }}</p>
        <div v-show="showChat && !localPersonNote" class="messenger__chat">
          <slot
            name="chat"
            :session-id="path.sessionId"
            :start-new="startNew"
            :agent-id="preferAgentId"
            :chat-key="chatKey"
            :project-chrome="projectChrome"
            :channel-gate="channelGate"
            :people-room="peopleRoom"
            :mention-people="mentionPeople"
            :room-model-ids="roomModelIds"
            :focus-message-id="focusMessageId"
            :focus-remote-id="focusRemoteId"
            :project-settings-id="settingsProjectId"
            :project-settings-request="projectSettingsRequest"
          />
        </div>
        <div v-if="projectPanels && roomTab === 'artifacts' && openProject" class="messenger__pane">
          <GitArtifact
            v-if="gitPath && isServerProject(openProject)"
            :project="openProject"
            :path="gitPath"
            :can-write="canManageProject"
            @close="gitPath = ''"
          />
          <ArtifactList
            v-else
            :project="openProject"
            :can-manage="canManageProject"
            @open-source="openArtifactSource"
            @open-git="gitPath = $event"
          />
        </div>
        <div v-else-if="projectPanels && roomTab === 'files' && openProject" class="messenger__pane">
          <RoomFiles :project="openProject" :can-write="canManageProject" />
        </div>
        <div v-else-if="agentWorkspace && roomTab === 'files'" class="messenger__pane">
          <AgentWorkspace :server-id="workspaceServerId" />
        </div>
      </div>
      <div v-else-if="!narrow && !rosterSheet" class="messenger__hint">
        {{ path.level === "home" ? t("messenger.pickPlace") : t("messenger.pickRoom") }}
      </div>

      <div v-if="showRoster && !narrow" class="messenger__side">
        <RoomRoster
          :rows="rosterRows"
          :can-add-person="actorCanAddPerson(actor)"
          :channel="rosterChannel"
          :engage-ids="rosterEngage.map((item) => item.memberId)"
          :engage="rosterEngage"
          :room-cap-tokens="rosterCapTokens"
          :room-cap-money="rosterCapMoney"
          :can-manage="actor.status === 'owner' || actor.status === 'admin'"
          :local-people="path.placeId === LOCAL_PLACE_ID"
          :server-people="path.placeId !== LOCAL_PLACE_ID"
          :can-add-own-model="Boolean(openServerRoom && actor.canAddOwnModel)"
          :own-models="ownModels"
          :need-access="path.placeId !== LOCAL_PLACE_ID"
          @close="rosterOpen = false"
          @add-person="addChannelPerson"
          @open-person="openServerPerson"
          @toggle-engage="toggleEngage"
          @set-role="setMemberRole"
          @set-limit="setEngageLimit"
          @add-own-model="addOwnModel"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.messenger {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  width: 100%;
  background: var(--bg);
  color: var(--text);
}
.messenger--local {
  background: var(--place-local);
}
.messenger--server {
  background: var(--place-server);
}
.messenger__crumbs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
}
.messenger__back,
.messenger__roster {
  border: 0;
  background: transparent;
  padding: 2px 6px;
}
.messenger__back {
  font-size: 18px;
  line-height: 18px;
}
.messenger__roster {
  margin-inline-start: auto;
  color: var(--muted);
  font-size: 13px;
}
.messenger__path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
}
.messenger__tabs {
  display: flex;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
}
.messenger__tab {
  border: 0;
  background: transparent;
  padding: 6px 8px;
  color: var(--muted);
}
.messenger__tab.is-on {
  color: var(--text);
  background: var(--panel-2);
}
.messenger__body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}
.messenger__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  overflow: auto;
  min-height: 0;
}
.messenger__body--split .messenger__list {
  width: 260px;
  flex: 0 0 260px;
  border-inline-end: 1px solid var(--border);
  background: var(--panel);
}
.messenger__body:not(.messenger__body--split) .messenger__list,
.messenger__sheet {
  flex: 1 1 auto;
  min-height: 0;
}
.messenger__sheet {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.messenger__sheet :deep(.roster),
.messenger__side :deep(.roster) {
  flex: 1 1 auto;
  min-height: 0;
}
.messenger__main,
.messenger__chat,
.messenger__pane {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}
.messenger__pane {
  overflow: auto;
  background: var(--panel);
  padding: 8px;
}
.messenger__pane :deep(.art) {
  width: 100%;
  box-sizing: border-box;
}
.messenger__side {
  display: flex;
  flex-direction: column;
  width: 240px;
  flex: 0 0 240px;
  border-inline-start: 1px solid var(--border);
  min-height: 0;
  overflow: hidden;
}
.messenger__chat :deep(.messenger-chat-host),
.messenger__chat :deep(.chat-panel) {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  border: 0;
  border-radius: 0;
}
.messenger__chat :deep(.messenger-chat-host) {
  display: flex;
}
/* Путь уже показан крошками: старая полоска вкладок спорит с новым чатом. */
.messenger__chat :deep(.chat-panel__tabbar) {
  display: none;
}
.messenger__hint,
.messenger__empty {
  margin: 0;
  padding: 16px;
  color: var(--muted);
}
.messenger__hint {
  flex: 1 1 auto;
}
.messenger__label {
  margin: 8px 4px 0;
  color: var(--muted);
  font-size: 12px;
}
.messenger__search {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.messenger__row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  text-align: start;
  border: 0;
  background: transparent;
  padding: 8px;
}
.messenger__row--nested {
  padding-inline-start: 20px;
}
.messenger__title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.messenger__dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.messenger__project {
  display: flex;
  align-items: center;
  gap: 4px;
}
.messenger__project .messenger__row {
  flex: 1 1 auto;
  min-width: 0;
}
.messenger__project-edit {
  flex: none;
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 8px;
}
.messenger__row small {
  color: var(--muted);
}
.messenger__row.is-on {
  background: var(--panel-2);
}
.messenger__fold {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  text-align: start;
  border: 0;
  background: transparent;
  padding: 8px;
  color: var(--text);
  font: inherit;
}
.messenger__fold-mark {
  color: var(--muted);
}
.messenger__form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px;
}
.messenger__check {
  display: flex;
  gap: 6px;
  align-items: center;
}
</style>
