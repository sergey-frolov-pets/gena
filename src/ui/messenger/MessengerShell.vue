<script setup lang="ts">
/**
 * Оболочка мессенджера: последние, место, комната и крошки.
 * Лента и композер остаются в ChatView.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { hitFromServer, mergeSearchHits } from "@/application/server-search";
import { relocateRoom, type RelocateMode, type RelocateSource } from "@/application/messenger-relocate";
import { relocatePlaces, relocateProjects } from "@/domain/messenger/relocate";
import { openServerSession } from "@/lib/server/server-sessions";
import ArtifactList from "@/components/ArtifactList.vue";
import { activeProjectId, activeSessionId, agents, clearMessages, createSession, loadAgents, loadSessions, messages, pinSession, removeSession, sessions, sessionsLoaded, setActiveProject, setActiveServer, setSessionTokenMode } from "@/lib/app/store";
import { setCreateIntent } from "@/lib/chat/create-intent";
import { agentRequiresTokens } from "@/lib/tokens/agent-lock";
import {
  LIST_GROUP_AGENT,
  LIST_GROUP_NONE,
  LIST_GROUP_PLACE,
  LIST_GROUP_PROJECT,
  groupList,
  type ListGroupMode,
} from "@/domain/messenger/list-group";
import { projectScope } from "@/lib/project/project-scope";
import { createProject, createServerProject } from "@/lib/project/projects";
import { deleteMembership, deleteRoom, listAllMemberships, listAllMessages, listMemberships, listProjects, listRooms, listServers, putMembership, putRoom, putSession } from "@/storage/db";
import ConfirmModal from "@/components/ConfirmModal.vue";
import { formatRowTime } from "@/domain/messenger/preview";
import { engageMemberNames, rowDetailLine } from "@/domain/messenger/row-detail";
import { clientFor } from "@/lib/server/gena-server";
import type { ServerPeopleRoom, ServerPerson, ServerRoomEngage } from "@/lib/server/gena-server";
import { isServerProject } from "@/lib/app/artifacts";
import { colorOfProject } from "@/lib/project/project-color";
import { busySessionIds } from "@/lib/chat/busy-sessions";
import {
  lastTurnMessage,
  matchesReplyFilter,
  readReplyMarks,
  replyMark,
  writeReplyMarks,
  type ReplyMark,
} from "@/domain/messenger/reply-mark";
import { groupMessagesBySession, messagesOfSession } from "@/domain/messenger/messages-by-session";
import { readModelPrices } from "@/domain/provider-account";
import { channelSpend, roomCapOf } from "@/domain/messenger/channel-gate";
import { isAutonomousRole } from "@/domain/messenger/autonomous";
import { newId } from "@/shared/id";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import type { Message, Project, Session } from "@/storage/types";
import type { GenaServer } from "@/domain/session";
import type { Room } from "@/domain/messenger/room";
import { chatRoomId, projectRoomId, roomOfSession, type EngageEntry } from "@/domain/messenger/room";
import type { Membership } from "@/domain/messenger/member";
import { recentFeed, type RecentRow } from "@/domain/messenger/recent";
import {
  COMPOSITION_FILTER_ANY,
  COMPOSITION_FILTER_PARTICIPANTS,
  COMPOSITION_FILTER_ROLES,
  PROJECT_FILTER_ALL,
  PROJECT_FILTER_NONE,
  matchesListFilter,
  matchesProjectId,
  rowPlaceId,
  type ListRowFacts,
} from "@/domain/messenger/list-filter";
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
import MessengerRow from "./MessengerRow.vue";
import InvitesBoard from "./InvitesBoard.vue";
import ChannelRolesPanel from "./ChannelRolesPanel.vue";
import { invitesBoardOpen, closeInvitesBoard } from "@/lib/messenger/invites-board";

const emit = defineEmits<{ openConnections: [] }>();

const { t, locale } = useLocale();

const NARROW_QUERY = "(max-width: 720px)";
/** Свёрнутая левая панель на широком экране. Значение «1» — панель спрятана. */
const LIST_COLLAPSED_KEY = "gena-messenger-list-collapsed";

function readListCollapsed(): boolean {
  try {
    return localStorage.getItem(LIST_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeListCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(LIST_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Приватный режим: выбор просто не запоминается между визитами.
  }
}

const path = ref<ShellPath>({ ...HOME_PATH });
const narrow = ref(false);
const listCollapsed = ref(typeof localStorage === "undefined" ? false : readListCollapsed());
/** На узком экране список и чат не стоят рядом, поэтому сворачивать нечего. */
const listFolded = computed(() => !narrow.value && listCollapsed.value);
const servers = ref<GenaServer[]>([]);
const projects = ref<Project[]>([]);
const rooms = ref<Room[]>([]);
/** История списка без глубокой обёртки: иначе каждая строка тормозит телефон на длинной переписке. */
const allMessages = shallowRef<Message[]>([]);
const messagesBySession = computed(() => groupMessagesBySession(allMessages.value));
const replyReads = ref<Record<string, number>>(readReplyMarks());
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
const workspaceChecked = ref(false);
const rosterOpen = ref(false);
/** Перечень нового чата, пока сессии ещё нет. */
const draftEngage = ref<EngageEntry[] | null>(null);
const selecting = ref(false);
const selectedKeys = ref<string[]>([]);
const projectForm = ref(false);
const projectTitle = ref("");
const projectError = ref("");
const pendingDelete = ref<{ keys: string[]; title: string; channel: boolean; many: boolean } | null>(null);
const deleteError = ref("");
const pendingRelocate = ref<{
  mode: RelocateMode;
  sources: RelocateSource[];
  title: string;
  many: boolean;
  sourcePlaceId: string;
  serverRoom: boolean;
} | null>(null);
const relocatePlaceId = ref(LOCAL_PLACE_ID);
const relocateProjectId = ref("");
const relocateError = ref("");
const relocateBusy = ref(false);
const listBody = ref<HTMLElement | null>(null);
const settingsProjectId = ref<string | null>(null);
const projectSettingsRequest = ref(0);
const canManageProject = ref(true);
const channelForm = ref(false);
const channelTitle = ref("");
const channelPicked = ref<string[]>([]);
const channelCapTokens = ref("");
const channelCapMoney = ref("");
const channelError = ref("");
const channelProjectId = ref("");
const channelProtected = ref(false);
const chatForm = ref(false);
const chatTitle = ref("");
const chatProtected = ref(false);
const chatAgentId = ref<string | null>(null);
/** Место и проект формы создания. Пустой фильтр подставляет локальное место. */
const createPlaceId = ref(LOCAL_PLACE_ID);
const chatProjectId = ref("");
const createMenuOpen = ref(false);
const filterOpen = ref(false);
/** Редкие поля фильтра: место, человек, состав. */
const filterMoreOpen = ref(false);
/** База прочитана: до этого пустой список — ещё не первый запуск. */
const shellReady = ref(false);
const listGroup = ref<ListGroupMode>(LIST_GROUP_NONE);
const searchOpen = ref(false);
const searchField = ref<HTMLElement | null>(null);
const searchButton = ref<HTMLElement | null>(null);
const headerSearchReady = ref(false);
const headerActionsReady = ref(false);
/** Место выпуска из меню «+». Пусто — взять место списка. */
const invitePlaceId = ref<string | null>(null);
const invitePlacePick = ref(false);
const invitePickId = ref(LOCAL_PLACE_ID);
const inviteServerRooms = ref<ServerPeopleRoom[]>([]);
const filterModelId = ref<string | null>(null);
const filterPersonId = ref<string | null>(null);
const filterComposition = ref(COMPOSITION_FILTER_ANY);
const filterMemberships = ref<Membership[]>([]);
/** Выбранное место на «Последних». Пусто — все места. */
const filterPlaceId = ref<string | null>(null);
/** Фильтр проекта: все, без проекта или id проекта. */
const filterProject = ref(PROJECT_FILTER_ALL);
const filterUnanswered = ref(false);
const filterUnread = ref(false);
const inviteOpen = ref(false);
const rolesOpen = ref(false);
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

function currentPlaceId(): string | null {
  if (path.value.level === "home") return filterPlaceId.value;
  return path.value.placeId;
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
  seedReplyReads();
  markOpenReplyRead();
  filterMemberships.value = await listAllMemberships();
}

onMounted(() => {
  void nextTick(() => {
    headerSearchReady.value = Boolean(document.getElementById("topbar-tools"));
    headerActionsReady.value = Boolean(document.getElementById("topbar-actions"));
  });
  document.addEventListener("pointerdown", onListPointer);
  if (typeof window.matchMedia === "function") {
    narrowQuery = window.matchMedia(NARROW_QUERY);
    syncNarrow();
    narrowQuery.addEventListener("change", syncNarrow);
  }
  void reloadShell().then(() => {
    shellReady.value = true;
    return refreshWorkspaceServer();
  });
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onListPointer);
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

watch(sessions, () => {
  void listAllMessages().then((rows) => {
    allMessages.value = rows;
    seedReplyReads();
    markOpenReplyRead();
  });
});

const feed = computed(() =>
  recentFeed(sessions.value, rooms.value, servers.value, t("messenger.localPlace")),
);

const listFilterExtra = computed(() => ({
  modelId: filterModelId.value,
  personId: filterPersonId.value,
  composition: filterComposition.value,
}));
const listFilterOn = computed(() =>
  Boolean(
    filterPlaceId.value ||
      filterProject.value !== PROJECT_FILTER_ALL ||
      filterModelId.value ||
      filterPersonId.value ||
      filterComposition.value ||
      filterUnanswered.value ||
      filterUnread.value,
  ),
);

/** Ни подключений, ни чатов: искать и фильтровать нечего, показываем первый шаг. */
const firstRun = computed(
  () =>
    shellReady.value &&
    sessionsLoaded.value &&
    agents.value.length === 0 &&
    sessions.value.length === 0 &&
    rooms.value.length === 0 &&
    servers.value.length === 0,
);

function factsForRow(row: RecentRow): ListRowFacts {
  const sessionId = row.room.sessionId ?? (row.kind === "session" ? row.id : null);
  const session = sessionId ? sessions.value.find((item) => item.id === sessionId) : undefined;
  const room = rooms.value.find((item) => item.id === row.id || (sessionId != null && item.sessionId === sessionId));
  const modelIds = new Set<string>();
  if (session?.agentId) modelIds.add(session.agentId);
  for (const item of room?.engage ?? []) modelIds.add(item.memberId);
  const scope = row.kind === "channel" ? "channel" : "chat";
  const scopeId = row.kind === "channel" ? row.id : sessionId;
  const members = scopeId
    ? filterMemberships.value.filter((item) => item.scope === scope && item.scopeId === scopeId)
    : [];
  return {
    modelIds: [...modelIds],
    personIds: members.filter((item) => item.memberKind === "person").map((item) => item.memberId),
    roleIds: members.map((item) => item.role).filter((role): role is string => Boolean(role)),
    roleMembers: members
      .filter((item) => item.role)
      .map((item) => `${item.memberId}|${item.role}`),
  };
}

function sessionPassesReplyFilter(sessionId: string | null | undefined): boolean {
  return matchesReplyFilter(replyKind(sessionId) || null, filterUnanswered.value, filterUnread.value);
}

function rowPassesFilter(row: RecentRow): boolean {
  return (
    matchesListFilter(row, filterPlaceId.value, filterProject.value, listFilterExtra.value, factsForRow(row)) &&
    sessionPassesReplyFilter(recentSessionId(row))
  );
}

const visibleFavorites = computed(() => feed.value.favorites.filter(rowPassesFilter));
const visibleRecent = computed(() => feed.value.recent.filter(rowPassesFilter));
const visibleProjects = computed(() => {
  const placeId = filterPlaceId.value;
  if (!placeId) return projects.value;
  return projects.value.filter((project) => placeIdOfProject(project) === placeId);
});
const visibleServerChannels = computed(() =>
  serverChannels.value.filter(
    (room) =>
      matchesProjectId(room.projectId, filterProject.value) &&
      sessionPassesReplyFilter(peopleRoomSessionId(room.id)),
  ),
);
const visibleServerPeopleRooms = computed(() =>
  serverPeopleRooms.value.filter((room) => sessionPassesReplyFilter(peopleRoomSessionId(room.id))),
);
const visiblePlaceChannels = computed(() =>
  placeChannels.value.filter((room) => sessionPassesReplyFilter(room.sessionId)),
);
const visiblePlaceServerChannels = computed(() =>
  serverChannels.value.filter((room) => sessionPassesReplyFilter(peopleRoomSessionId(room.id))),
);
const visiblePlaceSessions = computed(() =>
  placeSessions.value.filter((session) => sessionPassesReplyFilter(session.id)),
);

type HomeListItem =
  | { tag: "recent"; row: RecentRow }
  | { tag: "channel"; room: ServerPeopleRoom }
  | { tag: "people"; room: ServerPeopleRoom };

function placeKeyOfRecent(row: RecentRow): string {
  return rowPlaceId(row) ?? LOCAL_PLACE_ID;
}

function projectKeyOf(projectId: string | null | undefined): string {
  return projectId || LIST_GROUP_NONE;
}

function agentKeyOfNames(names: readonly string[]): string {
  return names.join(", ");
}

function recentAgentNames(row: RecentRow): string[] {
  const sessionId = recentSessionId(row) ?? undefined;
  const session = sessionId ? sessions.value.find((item) => item.id === sessionId) : undefined;
  const stored = rooms.value.find((item) => item.id === row.id || (sessionId != null && item.sessionId === sessionId));
  const channel = stored?.kind === "channel" || row.kind === "channel";
  return engageMemberNames(
    channel ? stored?.engage ?? [] : stored?.engage,
    channel ? undefined : session?.agentId,
    agentName,
  );
}

function serverAgentNames(room: ServerPeopleRoom): string[] {
  const names = engageMemberNames(room.engage, undefined, (memberId) => {
    return room.models?.find((model) => model.memberId === memberId)?.name ?? agentName(memberId);
  });
  if (!room.engage && room.models?.length) return room.models.map((model) => model.name);
  return names;
}

function groupTitle(mode: ListGroupMode, key: string): string {
  if (mode === LIST_GROUP_PLACE) return placeTitleOf(key);
  if (mode === LIST_GROUP_PROJECT) {
    if (key === LIST_GROUP_NONE) return t("messenger.projectNone");
    return projectMarkName(key) || t("messenger.projectNone");
  }
  if (mode === LIST_GROUP_AGENT) return key || t("messenger.groupNoAgent");
  return "";
}

function homeItemKey(item: HomeListItem, mode: ListGroupMode): string {
  if (item.tag === "recent") {
    if (mode === LIST_GROUP_PLACE) return placeKeyOfRecent(item.row);
    if (mode === LIST_GROUP_PROJECT) return projectKeyOf(recentProjectId(item.row));
    return agentKeyOfNames(recentAgentNames(item.row));
  }
  if (mode === LIST_GROUP_PLACE) return listPlaceId.value ?? path.value.placeId ?? LOCAL_PLACE_ID;
  if (mode === LIST_GROUP_PROJECT) return projectKeyOf(item.room.projectId);
  return agentKeyOfNames(serverAgentNames(item.room));
}

const homeListItems = computed((): HomeListItem[] => {
  const items: HomeListItem[] = visibleRecent.value.map((row) => ({ tag: "recent", row }));
  for (const room of visibleServerChannels.value) items.push({ tag: "channel", room });
  if (filterPlaceId.value && filterPlaceId.value !== LOCAL_PLACE_ID) {
    for (const room of visibleServerPeopleRooms.value.filter((item) => matchesProjectId(item.projectId, filterProject.value))) {
      items.push({ tag: "people", room });
    }
  }
  return items;
});

const homeGroups = computed(() =>
  groupList(homeListItems.value, listGroup.value, (item) => homeItemKey(item, listGroup.value), (key) =>
    groupTitle(listGroup.value, key),
  ),
);

type PlaceChannelItem = { tag: "local"; room: Room } | { tag: "server"; room: ServerPeopleRoom };

function placeChannelKey(item: PlaceChannelItem, mode: ListGroupMode): string {
  if (mode === LIST_GROUP_PLACE) return path.value.placeId ?? LOCAL_PLACE_ID;
  if (mode === LIST_GROUP_PROJECT) {
    return projectKeyOf(item.tag === "local" ? channelProjectIdOf(item.room) : item.room.projectId);
  }
  if (item.tag === "local") {
    return agentKeyOfNames(
      engageMemberNames(item.room.engage, undefined, agentName),
    );
  }
  return agentKeyOfNames(serverAgentNames(item.room));
}

const placeChannelItems = computed((): PlaceChannelItem[] => [
  ...visiblePlaceChannels.value.map((room) => ({ tag: "local" as const, room })),
  ...visiblePlaceServerChannels.value.map((room) => ({ tag: "server" as const, room })),
]);

const placeChannelGroups = computed(() =>
  groupList(placeChannelItems.value, listGroup.value, (item) => placeChannelKey(item, listGroup.value), (key) =>
    groupTitle(listGroup.value, key),
  ),
);

type PlaceChatItem = { tag: "session"; session: Session } | { tag: "people"; room: ServerPeopleRoom };

function placeChatKey(item: PlaceChatItem, mode: ListGroupMode): string {
  if (mode === LIST_GROUP_PLACE) return path.value.placeId ?? LOCAL_PLACE_ID;
  if (item.tag === "session") {
    if (mode === LIST_GROUP_PROJECT) return projectKeyOf(item.session.projectId);
    return agentKeyOfNames(
      engageMemberNames(
        rooms.value.find((room) => room.sessionId === item.session.id)?.engage,
        item.session.agentId,
        agentName,
      ),
    );
  }
  if (mode === LIST_GROUP_PROJECT) return projectKeyOf(item.room.projectId);
  return agentKeyOfNames(serverAgentNames(item.room));
}

const placeChatItems = computed((): PlaceChatItem[] => {
  const items: PlaceChatItem[] = visiblePlaceSessions.value.map((session) => ({ tag: "session", session }));
  if (path.value.level === "place" && path.value.placeId !== LOCAL_PLACE_ID) {
    for (const room of visibleServerPeopleRooms.value) items.push({ tag: "people", room });
  }
  return items;
});

const placeChatGroups = computed(() =>
  groupList(placeChatItems.value, listGroup.value, (item) => placeChatKey(item, listGroup.value), (key) =>
    groupTitle(listGroup.value, key),
  ),
);

const filterPeople = computed(() => {
  const seen = new Map<string, string>();
  seen.set(LOCAL_PERSON_ID, t("messenger.you"));
  for (const item of filterMemberships.value) {
    if (item.memberKind !== "person" || seen.has(item.memberId)) continue;
    seen.set(item.memberId, item.name?.trim() || item.memberId);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
});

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
  mergeSearchHits(searchLocal(sessions.value, allMessages.value, query.value).map(withRemote), remoteHits.value).filter(
    (hit) => sessionPassesReplyFilter(hit.sessionId),
  ),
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
  if (path.value.level === "home") return "";
  if (path.value.level === "place") return placeTitle.value;
  return path.value.roomTitle || t("messenger.untitled");
});

/** Вторая строка заголовка: с кем или что открыто; место — только если это сервер. */
const roomCaption = computed(() => {
  if (path.value.level !== "room") return "";
  const parts: string[] = [];
  if (path.value.roomKind === "channel") parts.push(t("messenger.kindChannel"));
  else if (path.value.roomKind === "project") parts.push(t("messenger.kindProject"));
  else {
    const session = sessions.value.find((item) => item.id === path.value.sessionId);
    const agent = agents.value.find((item) => item.id === (session?.agentId ?? preferAgentId.value));
    parts.push(agent?.name ?? t("messenger.kindChat"));
  }
  if (path.value.placeId && path.value.placeId !== LOCAL_PLACE_ID) parts.push(placeTitle.value);
  return parts.join(" · ");
});

const workspaceOff = computed(() => {
  if (!workspaceChecked.value || workspaceServerId.value) return false;
  if (path.value.level !== "room" || !path.value.placeId || path.value.placeId === LOCAL_PLACE_ID) return false;
  if (peopleRoom.value) return false;
  return path.value.roomKind === "chat" || path.value.roomKind === "quick";
});

const placeKind = computed(() => {
  if (path.value.level === "home" || !path.value.placeId || path.value.placeId === LOCAL_PLACE_ID) {
    return path.value.level === "home" ? "home" : "local";
  }
  return "server";
});

const placeChannels = computed(() => {
  const placeId = listPlaceId.value;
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

const issuePlaceId = computed(() => {
  if (invitePlaceId.value) return invitePlaceId.value;
  if (path.value.level === "place") return path.value.placeId;
  return filterPlaceId.value;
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

const issueActor = computed(() => actorOfPlace(issuePlaceId.value ?? null));
const issueCanIssue = computed(() => issueActor.value.status === "owner" || issueActor.value.status === "admin");

const issueChannels = computed(() => {
  const placeId = issuePlaceId.value;
  if (!placeId) return [];
  const local = rooms.value.filter((room) => room.kind === "channel" && room.placeId === placeId);
  const remote =
    placeId === (path.value.level === "home" ? filterPlaceId.value : path.value.placeId)
      ? serverChannels.value
      : inviteServerRooms.value.filter((room) => room.kind === "channel");
  return [...local, ...remote].map((room) => ({
    id: room.id,
    title: room.title,
    roles: "channelRoles" in room ? room.channelRoles ?? [] : [],
  }));
});

const issueChats = computed(() => {
  const placeId = issuePlaceId.value;
  if (!placeId) return [];
  const channelSessions = new Set(
    rooms.value
      .filter((room) => room.kind === "channel" && room.placeId === placeId)
      .map((room) => room.sessionId)
      .filter((id): id is string => Boolean(id)),
  );
  return sessions.value
    .filter((session) => sessionPlaceId(session) === placeId && !channelSessions.has(session.id))
    .map((session) => ({ id: session.id, title: session.title || t("messenger.untitled") }));
});

const issueProjects = computed(() => {
  const placeId = issuePlaceId.value;
  if (!placeId) return [];
  return projects.value
    .filter((project) => placeIdOfProject(project) === placeId)
    .map((project) => ({ id: project.id, title: project.name }));
});
const canCreatePeopleRoom = computed(
  () => Boolean(listPlaceId.value && listPlaceId.value !== LOCAL_PLACE_ID) && canManageChannel(),
);

const placeSessions = computed(() => {
  const placeId = listPlaceId.value;
  if (!placeId) return [];
  const channelSessions = new Set(
    placeChannels.value.map((room) => room.sessionId).filter((id): id is string => Boolean(id)),
  );
  return sessions.value.filter(
    (session) => sessionPlaceId(session) === placeId && !channelSessions.has(session.id),
  );
});

const listPlaceId = computed(() => filterPlaceId.value ?? path.value.placeId);

const createProjects = computed(() =>
  projects.value.filter((project) => placeIdOfProject(project) === createPlaceId.value),
);

const filterEditProject = computed(() => {
  if (filterProject.value === PROJECT_FILTER_ALL || filterProject.value === PROJECT_FILTER_NONE) return null;
  return projects.value.find((project) => project.id === filterProject.value) ?? null;
});

const canCreateChannel = computed(() => {
  const placeId = listPlaceId.value ?? (path.value.level === "home" ? LOCAL_PLACE_ID : null);
  if (!placeId) return false;
  if (placeId === LOCAL_PLACE_ID) return true;
  return actor.value.status === "owner" || actor.value.status === "admin";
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

const rosterSheet = computed(
  () => rosterOpen.value && narrow.value && (path.value.level !== "home" || Boolean(filterPlaceId.value)),
);
const showList = computed(() => {
  if (rosterSheet.value) return false;
  return !narrow.value || path.value.level !== "room";
});
const showRoom = computed(() => path.value.level === "room" && !rosterSheet.value);
const showChat = computed(() => showRoom.value && (roomTabs.value.length === 1 || roomTab.value === "chat"));
/** Чат уже открывали: держим его смонтированным, чтобы ответ не оборвался при возврате к списку. */
const chatHeld = ref(false);
watch(showRoom, (open) => {
  if (open) chatHeld.value = true;
});
const showRoster = computed(() => rosterOpen.value && (path.value.level !== "home" || Boolean(filterPlaceId.value)));

function sessionPlaceId(session: Session): string | null {
  const place = placeOfSession(session);
  if (place.kind === "local") return LOCAL_PLACE_ID;
  return place.placeId;
}

function editProject(project: Project): void {
  openProjectRoom(project);
  settingsProjectId.value = project.id;
  projectSettingsRequest.value += 1;
}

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

function resetRoomChrome(): void {
  roomTab.value = "chat";
  rosterOpen.value = false;
  draftEngage.value = null;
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
  void reloadShell().then(() => loadPeopleRooms());
}

function onListPointer(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (searchOpen.value && !searchField.value?.contains(target) && !searchButton.value?.contains(target)) {
    searchOpen.value = false;
  }
}

async function toggleSearch(): Promise<void> {
  searchOpen.value = !searchOpen.value;
  createMenuOpen.value = false;
  filterOpen.value = false;
  if (!searchOpen.value) return;
  await nextTick();
  searchField.value?.querySelector("input")?.focus();
}

function openNewInvite(): void {
  createMenuOpen.value = false;
  inviteOpen.value = false;
  const known = filterPlaceId.value ?? path.value.placeId;
  if (known) {
    invitePlaceId.value = known;
    invitePlacePick.value = false;
    issueOpen.value = issueCanIssue.value;
    void loadInviteRooms(known);
    return;
  }
  invitePlaceId.value = null;
  invitePickId.value = LOCAL_PLACE_ID;
  invitePlacePick.value = true;
  issueOpen.value = false;
}

function confirmInvitePlace(): void {
  const placeId = invitePickId.value || LOCAL_PLACE_ID;
  invitePlaceId.value = placeId;
  invitePlacePick.value = false;
  void loadInviteRooms(placeId).then(() => {
    issueOpen.value = actorOfPlace(placeId).status === "owner" || actorOfPlace(placeId).status === "admin";
  });
}

async function loadInviteRooms(placeId: string): Promise<void> {
  if (placeId === LOCAL_PLACE_ID) {
    inviteServerRooms.value = [];
    return;
  }
  const server = servers.value.find((item) => item.id === placeId);
  if (!server) {
    inviteServerRooms.value = [];
    return;
  }
  try {
    const client = await clientFor(server);
    inviteServerRooms.value = await client.listPeopleRooms();
  } catch {
    inviteServerRooms.value = [];
  }
}

function closeIssue(): void {
  issueOpen.value = false;
  invitePlaceId.value = null;
  invitePlacePick.value = false;
  inviteServerRooms.value = [];
}

function setFilterPlace(value: string): void {
  filterPlaceId.value = value || null;
  if (
    filterProject.value !== PROJECT_FILTER_ALL &&
    filterProject.value !== PROJECT_FILTER_NONE &&
    !visibleProjects.value.some((project) => project.id === filterProject.value)
  ) {
    filterProject.value = PROJECT_FILTER_ALL;
  }
  inviteOpen.value = false;
  closeIssue();
  void loadPeopleRooms();
}

function resetListFilters(): void {
  filterPlaceId.value = null;
  filterProject.value = PROJECT_FILTER_ALL;
  filterModelId.value = null;
  filterPersonId.value = null;
  filterComposition.value = COMPOSITION_FILTER_ANY;
  filterUnanswered.value = false;
  filterUnread.value = false;
  filterOpen.value = false;
  inviteOpen.value = false;
  closeIssue();
}

function selectedCreateProject(): string | null {
  return filterProject.value !== PROJECT_FILTER_ALL && filterProject.value !== PROJECT_FILTER_NONE
    ? filterProject.value
    : null;
}

function defaultCreatePlace(): string {
  return filterPlaceId.value ?? path.value.placeId ?? LOCAL_PLACE_ID;
}

function projectForCreatePlace(projectId: string | null): string {
  if (!projectId) return "";
  const project = projects.value.find((item) => item.id === projectId);
  return project && placeIdOfProject(project) === createPlaceId.value ? projectId : "";
}

function openChatForm(agentId: string | null = null): void {
  createMenuOpen.value = false;
  chatForm.value = true;
  channelForm.value = false;
  projectForm.value = false;
  chatTitle.value = "";
  createPlaceId.value = defaultCreatePlace();
  chatProjectId.value = projectForCreatePlace(selectedCreateProject());
  chatAgentId.value = agentId ?? agents.value[0]?.id ?? null;
  const agent = agents.value.find((item) => item.id === chatAgentId.value);
  chatProtected.value = agentRequiresTokens(agent);
}

function closeChatForm(): void {
  chatForm.value = false;
  chatTitle.value = "";
  chatProtected.value = false;
  chatAgentId.value = null;
}

function submitChatForm(): void {
  const agentId = chatAgentId.value ?? agents.value[0]?.id ?? null;
  if (!agentId) return;
  setCreateIntent(chatTitle.value, chatProtected.value);
  const projectId = chatProjectId.value || null;
  const placeId = createPlaceId.value;
  closeChatForm();
  startChat(agentId, projectId, placeId);
}

function openChannelCreate(): void {
  createMenuOpen.value = false;
  chatForm.value = false;
  projectForm.value = false;
  roomForm.value = false;
  channelForm.value = true;
  channelProtected.value = false;
  createPlaceId.value = defaultCreatePlace();
  channelProjectId.value = projectForCreatePlace(selectedCreateProject());
}

function openProjectCreate(): void {
  createMenuOpen.value = false;
  chatForm.value = false;
  channelForm.value = false;
  createPlaceId.value = defaultCreatePlace();
  projectForm.value = true;
}

function onCreatePlaceChange(): void {
  chatProjectId.value = projectForCreatePlace(chatProjectId.value);
  channelProjectId.value = projectForCreatePlace(channelProjectId.value);
}

async function protectCreatedSession(sessionId: string, agentId: string | undefined, wanted: boolean): Promise<void> {
  const agent = agents.value.find((item) => item.id === agentId);
  if (!wanted && !agentRequiresTokens(agent)) return;
  await setSessionTokenMode(sessionId, true);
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
  if (path.value.level === "home") filterPlaceId.value = placeIdOfProject(project);
  const session = placeSessions.value
    .filter((item) => item.projectId === project.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (session) {
    chooseSession(session);
    return;
  }
  startChat(agents.value[0]?.id ?? null, project.id);
}

function startChat(agentId: string | null, projectId: string | null = null, placeId = currentPlaceId() ?? LOCAL_PLACE_ID): void {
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

function channelMessages(sessionId: string): Message[] {
  if (activeSessionId.value === sessionId) {
    const live = messages.value.filter((item) => item.sessionId === sessionId);
    if (live.length > 0) return live;
  }
  return messagesOfSession(messagesBySession.value, sessionId);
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

async function openPeopleRoom(room: ServerPeopleRoom): Promise<void> {
  const placeId = currentPlaceId();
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
  setActiveProject(room.projectId ?? null);
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  localPersonNote.value = false;
  resetRoomChrome();
  path.value = openRoom(placeId, session.id, room.title, {
    kind: room.kind === "channel" ? "channel" : "chat",
    projectId: room.projectId ?? null,
    roomId: room.id,
  });
  await refreshPeopleMemberships(room.id);
}

async function openServerPerson(personId: string, name: string): Promise<void> {
  const placeId = currentPlaceId();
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
  const projectId = channelProjectIdOf(room);
  setActiveProject(projectId);
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  localPersonNote.value = false;
  roomModelIds.value = null;
  resetRoomChrome();
  path.value = openRoom(room.placeId, session.id, room.title, {
    kind: "channel",
    projectId,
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
  const placeId = createPlaceId.value || currentPlaceId();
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
    const room = await client.createPeopleRoom({
      kind,
      title,
      ...(channelProjectId.value ? { projectId: channelProjectId.value } : {}),
    });
    for (const id of picked) {
      const agent = agents.value.find((item) => item.id === id);
      if (agent) await client.addPeopleRoomModel(room.id, agent.id, agent.name);
    }
    await client.patchPeopleRoom(room.id, {
      engage: picked.map((memberId) => ({ memberId })),
      capTokens: capAmount(channelCapTokens.value),
      capMoney: capAmount(channelCapMoney.value),
    });
    const wantedProtection = channelProtected.value;
    closeChannelForm();
    channelError.value = "";
    await loadPeopleRooms();
    const saved = peopleRooms.value.find((item) => item.id === room.id) ?? room;
    await openPeopleRoom(saved);
    const tag = peopleRoomTag(saved.id);
    const created = sessions.value.find((item) => item.tags?.includes(tag) && item.serverRef === placeId);
    if (created && (created.messageCount ?? 0) === 0) {
      await protectCreatedSession(created.id, created.agentId, wantedProtection);
    }
  } catch (err) {
    channelError.value = err instanceof Error ? err.message : String(err);
  }
}

async function createLocalChannel(): Promise<void> {
  if (!canCreateChannel.value) return;
  const chosenPlaceId = createPlaceId.value || currentPlaceId();
  if (chosenPlaceId && chosenPlaceId !== LOCAL_PLACE_ID) {
    await createServerRoom(roomForm.value ? "chat" : "channel");
    return;
  }
  const title = channelTitle.value.trim();
  const picked = channelPicked.value.filter((id) => agents.value.some((agent) => agent.id === id));
  if (!title || picked.length === 0) {
    channelError.value = t("messenger.channelNeedAgent");
    return;
  }
  const placeId = chosenPlaceId || LOCAL_PLACE_ID;
  const projectId = channelProjectId.value || undefined;
  const session = await createSession(picked[0]!, title, projectId);
  await protectCreatedSession(session.id, picked[0], channelProtected.value);
  const now = Date.now();
  const room: Room = {
    id: newId("channel"),
    placeId,
    kind: "channel",
    title,
    sessionId: session.id,
    ...(projectId ? { projectId } : {}),
    engage: picked.map((memberId) => ({ memberId })),
    capTokens: capAmount(channelCapTokens.value) || undefined,
    capMoney: capAmount(channelCapMoney.value) || undefined,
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
  closeChannelForm();
  await reloadShell();
  await openChannel(room);
}

function capAmount(value: string): number {
  const amount = Number(String(value).replace(",", "."));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function closeChannelForm(): void {
  channelForm.value = false;
  roomForm.value = false;
  channelTitle.value = "";
  channelPicked.value = [];
  channelCapTokens.value = "";
  channelCapMoney.value = "";
  channelProjectId.value = "";
  channelProtected.value = false;
  channelError.value = "";
}

function rowKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function rowTime(updatedAt: number): string {
  return formatRowTime(updatedAt, Date.now(), locale.value);
}

function agentName(memberId: string): string | undefined {
  return agents.value.find((agent) => agent.id === memberId)?.name;
}

function localRowDetail(placeId: string, sessionId: string | undefined, room?: Room): string {
  const session = sessionId ? sessions.value.find((item) => item.id === sessionId) : undefined;
  const stored = room ?? (sessionId ? rooms.value.find((item) => item.sessionId === sessionId) : undefined);
  const channel = stored?.kind === "channel";
  const names = engageMemberNames(
    channel ? stored?.engage ?? [] : stored?.engage,
    channel ? undefined : session?.agentId,
    agentName,
  );
  // Чатов на этом устройстве большинство: место называем, только если больше сказать нечего.
  if (placeId === LOCAL_PLACE_ID && names.length > 0) return rowDetailLine("", names);
  return rowDetailLine(placeTitleOf(placeId), names);
}

function recentRowDetail(row: RecentRow): string {
  const placeId = rowPlaceId(row) ?? LOCAL_PLACE_ID;
  if (row.kind === "channel") {
    return localRowDetail(placeId, row.room.sessionId ?? undefined, rooms.value.find((item) => item.id === row.id));
  }
  return localRowDetail(placeId, row.id);
}

function projectOfMark(projectId: string | null | undefined): Project | undefined {
  if (!projectId) return undefined;
  return projects.value.find((item) => item.id === projectId || item.remoteId === projectId);
}

function projectMarkColor(projectId: string | null | undefined): string {
  const project = projectOfMark(projectId);
  return project ? colorOfProject(project) : "";
}

function projectMarkName(projectId: string | null | undefined): string {
  return projectOfMark(projectId)?.name ?? "";
}

function sessionIsBusy(sessionId: string | null | undefined): boolean {
  return Boolean(sessionId && busySessionIds.value.has(sessionId));
}

function messagesOf(sessionId: string): Message[] {
  return messagesOfSession(messagesBySession.value, sessionId);
}

function seedReplyReads(): void {
  const next = { ...replyReads.value };
  let changed = false;
  for (const session of sessions.value) {
    if (next[session.id] != null) continue;
    const last = lastTurnMessage(messagesOf(session.id));
    next[session.id] = last?.createdAt ?? 0;
    changed = true;
  }
  if (!changed) return;
  replyReads.value = next;
  writeReplyMarks(next);
}

function markReplyRead(sessionId: string | null | undefined): void {
  if (!sessionId) return;
  const last = lastTurnMessage(messagesOf(sessionId));
  const at = Math.max(Date.now(), last?.createdAt ?? 0);
  if (replyReads.value[sessionId] === at) return;
  const next = { ...replyReads.value, [sessionId]: at };
  replyReads.value = next;
  writeReplyMarks(next);
}

function markOpenReplyRead(): void {
  if (path.value.level !== "room") return;
  markReplyRead(path.value.sessionId);
}

function replyKind(sessionId: string | null | undefined): ReplyMark | "" {
  if (!sessionId) return "";
  return replyMark(messagesOf(sessionId), sessionIsBusy(sessionId), replyReads.value[sessionId] ?? null) ?? "";
}

function replyStatus(sessionId: string | null | undefined): string {
  const mark = replyKind(sessionId);
  if (mark === "unanswered") return t("messenger.noReply");
  if (mark === "unread") return t("messenger.newReply");
  return "";
}

function toggleReplyFilter(kind: ReplyMark): void {
  if (kind === "unanswered") filterUnanswered.value = !filterUnanswered.value;
  else filterUnread.value = !filterUnread.value;
}

function clearReplyFilter(): void {
  filterUnanswered.value = false;
  filterUnread.value = false;
}

/** «Выбрать» в меню строки: включает выбор и сразу отмечает эту строку. */
function selectFrom(key: string): void {
  startSelect();
  toggleSelected(key);
}

function recentProjectId(row: RecentRow): string | null {
  if (row.kind === "channel") return row.room.projectId;
  return sessions.value.find((item) => item.id === row.id)?.projectId ?? row.room.projectId;
}

function recentSessionId(row: RecentRow): string | null {
  return row.kind === "session" ? row.id : row.room.sessionId;
}

function peopleRoomSessionId(roomId: string): string | undefined {
  const tag = peopleRoomTag(roomId);
  return sessions.value.find((item) => item.tags?.includes(tag))?.id;
}

function serverRowDetail(room: ServerPeopleRoom): string {
  const placeId = listPlaceId.value ?? path.value.placeId ?? "";
  const names = engageMemberNames(room.engage, undefined, (memberId) => {
    return room.models?.find((model) => model.memberId === memberId)?.name ?? agentName(memberId);
  });
  if (!room.engage && room.models?.length) {
    return rowDetailLine(
      placeTitleOf(placeId),
      room.models.map((model) => model.name),
    );
  }
  return rowDetailLine(placeTitleOf(placeId), names);
}

function toggleSelected(key: string): void {
  selectedKeys.value = selectedKeys.value.includes(key)
    ? selectedKeys.value.filter((item) => item !== key)
    : [...selectedKeys.value, key];
}

function startSelect(): void {
  selecting.value = true;
  selectedKeys.value = [];
}

function stopSelect(): void {
  selecting.value = false;
  selectedKeys.value = [];
}

async function toggleFavoriteSession(sessionId: string, pinned: boolean): Promise<void> {
  await pinSession(sessionId, !pinned);
}

async function toggleFavoriteRoom(room: Room): Promise<void> {
  await putRoom({ ...room, pinned: room.pinned !== true, updatedAt: Date.now() });
  await reloadShell();
}

function askDelete(keys: string[], title: string, channel: boolean): void {
  deleteError.value = "";
  pendingDelete.value = { keys, title, channel, many: keys.length > 1 };
}

function askDeleteSelected(): void {
  if (selectedKeys.value.length !== 1) {
    askDelete(selectedKeys.value, "", false);
    return;
  }
  const key = selectedKeys.value[0]!;
  const split = key.indexOf(":");
  const kind = key.slice(0, split);
  const id = key.slice(split + 1);
  if (kind === "session") {
    const title = sessions.value.find((item) => item.id === id)?.title || t("messenger.untitled");
    askDelete([key], title, false);
    return;
  }
  if (kind === "channel") {
    const title = rooms.value.find((item) => item.id === id)?.title || t("messenger.untitled");
    askDelete([key], title, true);
    return;
  }
  const room = peopleRooms.value.find((item) => item.id === id);
  askDelete([key], room?.title || t("messenger.untitled"), room?.kind === "channel");
}

const relocatePlaceChoices = computed(() => {
  const pending = pendingRelocate.value;
  if (!pending) return [];
  return pending.sources.reduce(
    (places, source) => {
      const placeId = source.kind === "server" ? source.placeId : pending.sourcePlaceId;
      const allowed = new Set(relocatePlaces(feed.value.places, placeId, source.kind === "server").map((place) => place.id));
      return places.filter((place) => allowed.has(place.id));
    },
    [...feed.value.places],
  );
});

type PinnableSelection = { kind: "session" | "channel"; id: string; pinned: boolean };

const selectedPinnable = computed(() => {
  const items: PinnableSelection[] = [];
  for (const key of selectedKeys.value) {
    const split = key.indexOf(":");
    const kind = key.slice(0, split);
    const id = key.slice(split + 1);
    if (kind === "session") {
      const session = sessions.value.find((item) => item.id === id);
      if (session) items.push({ kind: "session", id, pinned: session.pinned === true });
    } else if (kind === "channel") {
      const room = rooms.value.find((item) => item.id === id);
      if (room) items.push({ kind: "channel", id, pinned: room.pinned === true });
    }
  }
  return items;
});

const selectedAllPinned = computed(
  () => selectedPinnable.value.length > 0 && selectedPinnable.value.every((item) => item.pinned),
);

const relocateProjectChoices = computed(() => relocateProjects(projects.value, relocatePlaceId.value));

function askRelocate(
  mode: RelocateMode,
  source: RelocateSource,
  title: string,
  sourcePlaceId: string,
  serverRoom: boolean,
  projectId: string | null,
): void {
  relocateError.value = "";
  pendingRelocate.value = { mode, sources: [source], title, many: false, sourcePlaceId, serverRoom };
  relocatePlaceId.value = sourcePlaceId;
  relocateProjectId.value = projectId ?? "";
  void revealRelocatePanel();
}

function relocateSourceOf(key: string): { source: RelocateSource; placeId: string; projectId: string | null } | null {
  const split = key.indexOf(":");
  const kind = key.slice(0, split);
  const id = key.slice(split + 1);
  if (kind === "session") {
    const session = sessions.value.find((item) => item.id === id);
    if (!session) return null;
    return {
      source: { kind: "session", id },
      placeId: sessionPlaceId(session) ?? LOCAL_PLACE_ID,
      projectId: session.projectId ?? null,
    };
  }
  if (kind === "channel") {
    const room = rooms.value.find((item) => item.id === id);
    if (!room) return null;
    return { source: { kind: "channel", id }, placeId: room.placeId, projectId: channelProjectIdOf(room) };
  }
  if (kind === "server") {
    const placeId = listPlaceId.value;
    if (!placeId || placeId === LOCAL_PLACE_ID) return null;
    const room = peopleRooms.value.find((item) => item.id === id);
    return { source: { kind: "server", id, placeId }, placeId, projectId: room?.projectId ?? null };
  }
  return null;
}

function askRelocateSelected(mode: RelocateMode): void {
  const resolved = selectedKeys.value
    .map(relocateSourceOf)
    .filter((item): item is NonNullable<ReturnType<typeof relocateSourceOf>> => item !== null);
  if (resolved.length === 0) return;
  if (resolved.length === 1) {
    const only = resolved[0]!;
    const title =
      only.source.kind === "session"
        ? sessions.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled")
        : only.source.kind === "channel"
          ? rooms.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled")
          : peopleRooms.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled");
    askRelocate(mode, only.source, title, only.placeId, only.source.kind === "server", only.projectId);
    return;
  }
  const placeIds = new Set(resolved.map((item) => item.placeId));
  const projectIds = new Set(resolved.map((item) => item.projectId ?? ""));
  relocateError.value = "";
  pendingRelocate.value = {
    mode,
    sources: resolved.map((item) => item.source),
    title: "",
    many: true,
    sourcePlaceId: placeIds.size === 1 ? resolved[0]!.placeId : LOCAL_PLACE_ID,
    serverRoom: resolved.some((item) => item.source.kind === "server"),
  };
  relocatePlaceId.value = placeIds.size === 1 ? resolved[0]!.placeId : relocatePlaceChoices.value[0]?.id ?? LOCAL_PLACE_ID;
  relocateProjectId.value = projectIds.size === 1 ? (resolved[0]!.projectId ?? "") : "";
  void revealRelocatePanel();
}

async function pinSelected(): Promise<void> {
  if (selectedPinnable.value.length === 0) return;
  const pinned = !selectedAllPinned.value;
  for (const item of selectedPinnable.value) {
    if (item.kind === "session") await pinSession(item.id, pinned);
    else {
      const room = rooms.value.find((entry) => entry.id === item.id);
      if (room) await putRoom({ ...room, pinned, updatedAt: Date.now() });
    }
  }
  await reloadShell();
}

/** Панель выбора места стоит в начале списка: после прокрутки её нужно показать. */
async function revealRelocatePanel(): Promise<void> {
  await nextTick();
  const panel = listBody.value?.querySelector(".messenger__relocate");
  if (panel instanceof HTMLElement && typeof panel.scrollIntoView === "function") {
    panel.scrollIntoView({ block: "start" });
  }
}

function askRelocateRow(mode: RelocateMode, row: RecentRow): void {
  const placeId = rowPlaceId(row) ?? LOCAL_PLACE_ID;
  if (row.kind === "channel") {
    askRelocate(mode, { kind: "channel", id: row.id }, row.title || t("messenger.untitled"), placeId, false, row.room.projectId);
    return;
  }
  askRelocate(mode, { kind: "session", id: row.id }, row.title || t("messenger.untitled"), placeId, false, row.room.projectId);
}

function askRelocateSession(mode: RelocateMode, session: Session): void {
  const placeId = sessionPlaceId(session) ?? LOCAL_PLACE_ID;
  askRelocate(
    mode,
    { kind: "session", id: session.id },
    session.title || t("messenger.untitled"),
    placeId,
    false,
    session.projectId ?? null,
  );
}

function askRelocateChannel(mode: RelocateMode, room: Room): void {
  askRelocate(mode, { kind: "channel", id: room.id }, room.title, room.placeId, false, channelProjectIdOf(room));
}

function askRelocateServer(mode: RelocateMode, room: ServerPeopleRoom): void {
  const placeId = listPlaceId.value;
  if (!placeId || placeId === LOCAL_PLACE_ID) return;
  askRelocate(mode, { kind: "server", id: room.id, placeId }, room.title, placeId, true, room.projectId ?? null);
}

function chooseRelocatePlace(placeId: string): void {
  relocatePlaceId.value = placeId;
  const project = projects.value.find((item) => item.id === relocateProjectId.value);
  if (!project || placeIdOfProject(project) !== placeId) relocateProjectId.value = "";
}

function cancelRelocate(): void {
  pendingRelocate.value = null;
  relocateError.value = "";
  relocateBusy.value = false;
}

async function confirmRelocate(): Promise<void> {
  const pending = pendingRelocate.value;
  if (!pending || relocateBusy.value) return;
  relocateBusy.value = true;
  relocateError.value = "";
  try {
    for (const source of pending.sources) {
      await relocateRoom(pending.mode, source, {
        placeId: relocatePlaceId.value,
        projectId: relocateProjectId.value || null,
      });
    }
    const movedOpen =
      pending.mode === "move" &&
      path.value.level === "room" &&
      pending.sources.some((source) => path.value.sessionId === source.id || path.value.roomId === source.id);
    pendingRelocate.value = null;
    await loadSessions();
    await reloadShell();
    if (listPlaceId.value && listPlaceId.value !== LOCAL_PLACE_ID) await loadPeopleRooms();
    if (movedOpen) path.value = { ...HOME_PATH };
  } catch (err) {
    relocateError.value = err instanceof Error ? err.message : t("messenger.relocateFailed");
  } finally {
    relocateBusy.value = false;
  }
}

async function confirmDelete(): Promise<void> {
  const pending = pendingDelete.value;
  if (!pending) return;
  pendingDelete.value = null;
  try {
    for (const key of pending.keys) await deleteListItem(key);
    stopSelect();
    await loadSessions();
    await reloadShell();
    if (path.value.level === "room") {
      const gone = pending.keys.some((key) => key.endsWith(`:${path.value.sessionId}`) || key.endsWith(`:${path.value.roomId}`));
      if (gone) path.value = { ...HOME_PATH };
    }
    if (path.value.placeId && path.value.placeId !== LOCAL_PLACE_ID) await loadPeopleRooms();
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : t("messenger.deleteFailed");
  }
}

async function deleteListItem(key: string): Promise<void> {
  const split = key.indexOf(":");
  const kind = key.slice(0, split);
  const id = key.slice(split + 1);
  if (kind === "session") {
    const result = await removeSession(id);
    if (result.message) throw new Error(result.message);
    const owned = rooms.value.filter(
      (room) => room.sessionId === id && (room.kind === "chat" || room.kind === "quick"),
    );
    for (const room of owned) await deleteRoom(room.id);
    return;
  }
  if (kind === "channel") {
    const room = rooms.value.find((item) => item.id === id);
    if (!room) return;
    if (room.sessionId) {
      const result = await removeSession(room.sessionId);
      if (result.message) throw new Error(result.message);
    }
    const members = await listMemberships("channel", room.id);
    for (const member of members) await deleteMembership(member.id);
    await deleteRoom(room.id);
    return;
  }
  if (kind === "server") {
    const placeId = path.value.placeId;
    const server = placeId ? servers.value.find((item) => item.id === placeId) : undefined;
    if (!server) throw new Error(t("messenger.deleteFailed"));
    const client = await clientFor(server);
    await client.deletePeopleRoom(id);
    const tag = peopleRoomTag(id);
    const session = sessions.value.find((item) => item.tags?.includes(tag) && item.serverRef === placeId);
    if (session) await removeSession(session.id);
  }
}

async function createPlaceProject(): Promise<void> {
  const name = projectTitle.value.trim();
  if (!name) return;
  const placeId = createPlaceId.value || listPlaceId.value || LOCAL_PLACE_ID;
  try {
    const project = placeId === LOCAL_PLACE_ID
      ? await createProject(name)
      : await createServerProject(placeId, name);
    projectForm.value = false;
    projectTitle.value = "";
    projectError.value = "";
    await reloadShell();
    openProjectRoom(project);
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : String(err);
  }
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

watch(
  () => path.value.level,
  (level) => {
    if (level !== "room") return;
    createMenuOpen.value = false;
    filterOpen.value = false;
    markOpenReplyRead();
  },
);

watch(
  () => path.value.sessionId,
  () => {
    markOpenReplyRead();
  },
);

watch([activeSessionId, sessions], () => {
  syncOpenSession();
  if (path.value.roomKind === "channel") void reloadShell();
  if (path.value.sessionId && draftEngage.value) {
    const pending = draftEngage.value;
    void saveLocalEngage(pending).then(() => {
      if (draftEngage.value === pending) draftEngage.value = null;
    });
  }
}, { deep: true });

watch(projects, () => {
  syncOpenSession();
});

watch(activeProjectId, (id) => {
  if (!id || path.value.level !== "room") return;
  if (path.value.roomKind === "channel") return;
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
  if (tab === "files") return agentWorkspace.value ? t("messenger.tabAgentFiles") : t("messenger.tabFiles");
  return t("messenger.tabChat");
}

function toggleRoster(): void {
  rosterOpen.value = !rosterOpen.value;
  if (rosterOpen.value) void loadMemberships();
}

function toggleList(): void {
  listCollapsed.value = !listCollapsed.value;
  writeListCollapsed(listCollapsed.value);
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
    <Teleport to="#topbar-actions" :disabled="!headerActionsReady" defer>
      <div v-if="path.level !== 'room'" class="list-tools list-tools--lead">
        <div class="list-search">
          <div class="list-search__create">
            <button
              type="button"
              class="list-search__icon"
              data-list="create"
              :aria-label="t('messenger.create')"
              :aria-expanded="createMenuOpen"
              v-tip="createMenuOpen ? '' : t('messenger.create')"
              @click="createMenuOpen = !createMenuOpen; filterOpen = false"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <div v-if="createMenuOpen" class="list-search__menu" role="menu">
              <button type="button" role="menuitem" :disabled="agents.length === 0" @click="openChatForm()">{{ t("messenger.newChat") }}</button>
              <button v-if="canCreateChannel" type="button" role="menuitem" @click="openChannelCreate()">{{ t("messenger.newChannel") }}</button>
              <button type="button" role="menuitem" @click="openProjectCreate()">{{ t("messenger.newProject") }}</button>
              <button type="button" role="menuitem" data-list="invite" @click="openNewInvite">{{ t("messenger.newInvite") }}</button>
            </div>
          </div>
          <button
            v-if="!firstRun"
            ref="searchButton"
            type="button"
            class="list-search__icon"
            data-list="search"
            :class="{ 'is-on': searchOpen || query.trim() !== '' }"
            :aria-label="t('messenger.search')"
            :aria-expanded="searchOpen"
            :aria-pressed="searchOpen"
            v-tip="t('messenger.search')"
            @click="toggleSearch"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l5 5" />
            </svg>
          </button>
          <button
            v-if="!firstRun"
            type="button"
            class="list-search__icon"
            data-list="filter"
            :class="{ 'is-on': listFilterOn }"
            :aria-label="t('messenger.filter')"
            :aria-pressed="filterOpen"
            v-tip="t('messenger.filter')"
            @click="filterOpen = !filterOpen; createMenuOpen = false"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <path d="M4 6h16M7 12h10M10 18h4" />
            </svg>
          </button>
        </div>
      </div>
    </Teleport>
    <Teleport to="#topbar-tools" :disabled="!headerSearchReady" defer>
      <div v-if="path.level !== 'room' && (searchOpen || selecting || deleteError)" class="list-tools">
        <label v-if="searchOpen" ref="searchField" class="list-search__field">
          <span class="messenger__sr">{{ t("messenger.search") }}</span>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l5 5" />
          </svg>
          <input v-model="query" type="search" :aria-label="t('messenger.searchHint')" />
        </label>
        <div
          v-if="selecting"
          class="list-select"
          role="toolbar"
          :aria-label="t('messenger.rowMenu')"
        >
          <span class="list-select__count">{{ t("messenger.selectedCount", { count: selectedKeys.length }) }}</span>
          <button
            type="button"
            class="list-search__icon"
            data-select="pin"
            :disabled="selectedPinnable.length === 0"
            :aria-label="selectedAllPinned ? t('messenger.unpin') : t('messenger.pin')"
            v-tip="selectedAllPinned ? t('messenger.unpin') : t('messenger.pin')"
            @click="pinSelected"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 17v5" />
              <path d="M8 3h8l-1 7 3 3H6l3-3z" />
            </svg>
          </button>
          <button
            type="button"
            class="list-search__icon"
            data-select="move"
            :disabled="selectedKeys.length === 0"
            :aria-label="t('messenger.move')"
            v-tip="t('messenger.move')"
            @click="askRelocateSelected('move')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </button>
          <button
            type="button"
            class="list-search__icon"
            data-select="copy"
            :disabled="selectedKeys.length === 0"
            :aria-label="t('messenger.copy')"
            v-tip="t('messenger.copy')"
            @click="askRelocateSelected('copy')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="8" y="8" width="11" height="11" rx="2" />
              <path d="M5 16V6a2 2 0 0 1 2-2h10" />
            </svg>
          </button>
          <button
            type="button"
            class="list-search__icon list-select__delete"
            data-select="delete"
            :disabled="selectedKeys.length === 0"
            :aria-label="t('messenger.delete')"
            v-tip="t('messenger.delete')"
            @click="askDeleteSelected"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 7h14" />
              <path d="M10 7V5h4v2" />
              <path d="M8 7v12h8V7" />
            </svg>
          </button>
          <button type="button" class="messenger__action" data-select="done" @click="stopSelect">{{ t("messenger.selectDone") }}</button>
        </div>
        <p v-if="deleteError" class="messenger__empty" role="alert">{{ deleteError }}</p>
      </div>
    </Teleport>
    <InvitesBoard
      v-if="invitesBoardOpen"
      :actor="{ ...actor, memberId: peopleSelf?.id || LOCAL_PERSON_ID }"
      @close="closeInvitesBoard"
    />
    <header v-if="path.level !== 'home' || filterPlaceId" class="messenger__crumbs">
      <button
        v-if="path.level !== 'home'"
        type="button"
        class="messenger__back"
        :aria-label="t('messenger.back')"
        @click="goBack"
      >
        ←
      </button>
      <span class="messenger__heading">
        <strong class="messenger__path">{{ crumbPath }}</strong>
        <small v-if="roomCaption" class="messenger__caption">{{ roomCaption }}</small>
      </span>
      <button
        v-if="path.level !== 'home' || filterPlaceId"
        type="button"
        class="messenger__roster"
        :aria-pressed="rosterOpen"
        @click="toggleRoster"
      >
        {{ t("messenger.roster") }}
      </button>
      <button
        v-if="openChannelRoom"
        type="button"
        class="messenger__roster"
        :aria-pressed="rolesOpen"
        @click="rolesOpen = !rolesOpen"
      >
        {{ t("messenger.rolesTitle") }}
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
      <div
        v-if="showList"
        class="messenger__list"
        :class="{ 'messenger__list--collapsed': listFolded }"
      >
        <button
          v-if="!narrow"
          type="button"
          class="messenger__fold-list"
          :aria-expanded="!listFolded"
          :aria-label="listFolded ? t('messenger.listShow') : t('messenger.listHide')"
          v-tip="listFolded ? t('messenger.listShow') : t('messenger.listHide')"
          @click="toggleList"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-if="listFolded" d="m9 6 6 6-6 6" />
            <path v-else d="m15 6-6 6 6 6" />
          </svg>
        </button>
        <div v-show="!listFolded" ref="listBody" class="messenger__list-body">
        <form v-if="pendingRelocate" class="messenger__form messenger__relocate" @submit.prevent="confirmRelocate">
          <strong>{{ pendingRelocate.mode === "move" ? (pendingRelocate.many ? t("messenger.moveManyTitle") : t("messenger.moveTitle", { title: pendingRelocate.title })) : (pendingRelocate.many ? t("messenger.copyManyTitle") : t("messenger.copyTitle", { title: pendingRelocate.title })) }}</strong>
          <p class="messenger__label">{{ t("messenger.relocatePlace") }}</p>
          <button
            v-for="place in relocatePlaceChoices"
            :key="place.id"
            type="button"
            class="messenger__row messenger__row--nested"
            :class="{ 'is-on': relocatePlaceId === place.id }"
            :aria-pressed="relocatePlaceId === place.id"
            @click="chooseRelocatePlace(place.id)"
          >
            <span>{{ place.title }}</span>
          </button>
          <p v-if="pendingRelocate.serverRoom" class="messenger__empty">{{ t("messenger.relocateServerOnly") }}</p>
          <p class="messenger__label">{{ t("messenger.relocateProject") }}</p>
          <button
            type="button"
            class="messenger__row messenger__row--nested"
            :class="{ 'is-on': relocateProjectId === '' }"
            :aria-pressed="relocateProjectId === ''"
            @click="relocateProjectId = ''"
          >
            <span>{{ t("messenger.projectNone") }}</span>
          </button>
          <button
            v-for="project in relocateProjectChoices"
            :key="project.id"
            type="button"
            class="messenger__row messenger__row--nested"
            :class="{ 'is-on': relocateProjectId === project.id }"
            :aria-pressed="relocateProjectId === project.id"
            @click="relocateProjectId = project.id"
          >
            <span>{{ project.name }}</span>
          </button>
          <p v-if="relocateError" class="messenger__empty" role="alert">{{ relocateError }}</p>
          <div class="messenger__toolbar">
            <button type="submit" class="messenger__action" :disabled="relocateBusy">
              {{ pendingRelocate.mode === "move" ? t("messenger.relocateDoMove") : t("messenger.relocateDoCopy") }}
            </button>
            <button type="button" class="messenger__action" @click="cancelRelocate">{{ t("messenger.cancel") }}</button>
          </div>
        </form>
        <div v-if="filterOpen" class="messenger__form list-filter">
          <div class="list-filter__chips">
            <button
              type="button"
              class="list-filter__chip"
              data-list="any-reply"
              :class="{ 'is-on': !filterUnanswered && !filterUnread }"
              :aria-pressed="!filterUnanswered && !filterUnread"
              @click="clearReplyFilter"
            >
              {{ t("messenger.projectAll") }}
            </button>
            <button
              type="button"
              class="list-filter__chip"
              data-list="unanswered"
              :class="{ 'is-on': filterUnanswered }"
              :aria-pressed="filterUnanswered"
              @click="toggleReplyFilter('unanswered')"
            >
              {{ t("messenger.filterUnanswered") }}
            </button>
            <button
              type="button"
              class="list-filter__chip"
              data-list="unread"
              :class="{ 'is-on': filterUnread }"
              :aria-pressed="filterUnread"
              @click="toggleReplyFilter('unread')"
            >
              {{ t("messenger.filterUnread") }}
            </button>
          </div>
          <label>
            <span>{{ t("messenger.projects") }}</span>
            <span class="messenger__project">
              <select v-model="filterProject" data-filter="project">
                <option :value="PROJECT_FILTER_ALL">{{ t("messenger.projectAll") }}</option>
                <option :value="PROJECT_FILTER_NONE">{{ t("messenger.projectNone") }}</option>
                <option v-for="project in visibleProjects" :key="project.id" :value="project.id">{{ project.name }}</option>
              </select>
              <button
                v-if="filterEditProject"
                type="button"
                class="messenger__project-edit"
                :aria-label="t('project.editTitle')"
                @click="editProject(filterEditProject)"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 20h4l10-10-4-4L4 16v4z" />
                </svg>
              </button>
            </span>
          </label>
          <label>
            <span>{{ t("messenger.modelOrAgent") }}</span>
            <select :value="filterModelId ?? ''" @change="filterModelId = ($event.target as HTMLSelectElement).value || null">
              <option value="">{{ t("messenger.filterAny") }}</option>
              <option v-for="agent in agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option>
            </select>
          </label>
          <label>
            <span>{{ t("messenger.group") }}</span>
            <select v-model="listGroup" data-list="group">
              <option :value="LIST_GROUP_NONE">{{ t("messenger.groupNone") }}</option>
              <option :value="LIST_GROUP_PLACE">{{ t("messenger.groupPlace") }}</option>
              <option :value="LIST_GROUP_PROJECT">{{ t("messenger.groupProject") }}</option>
              <option :value="LIST_GROUP_AGENT">{{ t("messenger.groupAgent") }}</option>
            </select>
          </label>
          <button
            type="button"
            class="list-filter__link"
            data-list="more"
            :aria-expanded="filterMoreOpen"
            @click="filterMoreOpen = !filterMoreOpen"
          >
            {{ t("messenger.filterMore") }} {{ filterMoreOpen ? "⌃" : "›" }}
          </button>
          <template v-if="filterMoreOpen">
            <label>
              <span>{{ t("messenger.places") }}</span>
              <select data-filter="place" :value="filterPlaceId ?? ''" @change="setFilterPlace(($event.target as HTMLSelectElement).value)">
                <option value="">{{ t("messenger.filterAny") }}</option>
                <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
              </select>
            </label>
            <label>
              <span>{{ t("messenger.filterPerson") }}</span>
              <select :value="filterPersonId ?? ''" @change="filterPersonId = ($event.target as HTMLSelectElement).value || null">
                <option value="">{{ t("messenger.filterAny") }}</option>
                <option v-for="person in filterPeople" :key="person.id" :value="person.id">{{ person.name }}</option>
              </select>
            </label>
            <label>
              <span>{{ t("messenger.filterComposition") }}</span>
              <select v-model="filterComposition">
                <option :value="COMPOSITION_FILTER_ANY">{{ t("messenger.filterAny") }}</option>
                <option :value="COMPOSITION_FILTER_ROLES">{{ t("messenger.filterRoles") }}</option>
                <option :value="COMPOSITION_FILTER_PARTICIPANTS">{{ t("messenger.filterParticipants") }}</option>
              </select>
            </label>
          </template>
          <button
            v-if="listFilterOn"
            type="button"
            class="list-filter__link"
            data-list="reset"
            @click="resetListFilters"
          >
            {{ t("messenger.filterReset") }}
          </button>
        </div>
        <form v-if="chatForm" class="messenger__form" @submit.prevent="submitChatForm">
          <strong>{{ t("messenger.newChat") }}</strong>
          <label>
            <span>{{ t("messenger.chatNameOptional") }}</span>
            <input v-model="chatTitle" type="text" />
          </label>
          <label v-if="feed.places.length > 1">
            <span>{{ t("messenger.places") }}</span>
            <select v-model="createPlaceId" @change="onCreatePlaceChange">
              <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
            </select>
          </label>
          <label>
            <span>{{ t("messenger.channelProject") }}</span>
            <select v-model="chatProjectId">
              <option value="">{{ t("messenger.projectNone") }}</option>
              <option v-for="project in createProjects" :key="project.id" :value="project.id">{{ project.name }}</option>
            </select>
          </label>
          <label class="messenger__check">
            <input v-model="chatProtected" type="checkbox" />
            <span>{{ t("messenger.hidePersonal") }}</span>
          </label>
          <p v-if="chatProtected" class="messenger__hint">{{ t("messenger.protectedChatHint") }}</p>
          <div class="messenger__toolbar">
            <button type="submit" class="messenger__action messenger__action--primary" :disabled="agents.length === 0">{{ t("messenger.chatCreate") }}</button>
            <button type="button" class="messenger__action" @click="closeChatForm">{{ t("messenger.cancel") }}</button>
          </div>
        </form>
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
        <template v-else-if="path.level !== 'place'">
            <div v-if="filterPlaceId" class="messenger__toolbar">
              <button v-if="!inviteOpen" type="button" class="messenger__action" @click="inviteOpen = true; issueOpen = false">{{ t("messenger.acceptInvite") }}</button>
              <button v-if="canIssue && !issueOpen" type="button" class="messenger__action" @click="issueOpen = true; inviteOpen = false">{{ t("messenger.issueInvite") }}</button>
            </div>
            <InviteAccept
              v-if="filterPlaceId && inviteOpen"
              :actor="{ ...actor, memberId: peopleSelf?.id || LOCAL_PERSON_ID }"
              :acceptor-name="peopleSelf?.name || t('messenger.you')"
              :place-title="placeTitleOf"
              @close="inviteOpen = false"
              @accepted="onInviteAccepted"
            />
            <form v-if="invitePlacePick" class="messenger__form" @submit.prevent="confirmInvitePlace">
              <label>
                <span>{{ t("messenger.places") }}</span>
                <select v-model="invitePickId" data-invite="place">
                  <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
                </select>
              </label>
              <div class="messenger__toolbar">
                <button type="submit" class="messenger__action">{{ t("messenger.newInvite") }}</button>
                <button type="button" class="messenger__action" @click="closeIssue">{{ t("messenger.cancel") }}</button>
              </div>
            </form>
            <InviteIssue
              v-if="issueOpen && issuePlaceId && issueCanIssue"
              :actor="{ ...issueActor, memberId: peopleSelf?.id || undefined }"
              :place-id="issuePlaceId"
              :channels="issueChannels"
              :chats="issueChats"
              :projects="issueProjects"
              :agents="agents"
              @close="closeIssue"
            />
            <form v-if="projectForm" class="messenger__form" @submit.prevent="createPlaceProject">
              <label>
                <span>{{ t("messenger.places") }}</span>
                <select v-model="createPlaceId" @change="onCreatePlaceChange">
                  <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
                </select>
              </label>
              <label>
                <span>{{ t("messenger.projectName") }}</span>
                <input v-model="projectTitle" type="text" />
              </label>
              <p v-if="projectError" class="messenger__empty">{{ projectError }}</p>
              <div class="messenger__toolbar">
                <button type="submit" class="messenger__action">{{ t("messenger.projectCreate") }}</button>
                <button type="button" class="messenger__action" @click="projectForm = false; projectTitle = ''; projectError = ''">{{ t("messenger.cancel") }}</button>
              </div>
            </form>
            <form
              v-if="(canCreateChannel || canCreatePeopleRoom) && channelForm"
              class="messenger__form"
              @submit.prevent="createLocalChannel"
            >
              <label>
                <span>{{ t("messenger.channelName") }}</span>
                <input
                  v-model="channelTitle"
                  type="text"
                  :placeholder="t('messenger.channelTitle')"
                />
              </label>
              <label>
                <span>{{ t("messenger.places") }}</span>
                <select v-model="createPlaceId" @change="onCreatePlaceChange">
                  <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
                </select>
              </label>
              <label>
                <span>{{ t("messenger.channelProject") }}</span>
                <select v-model="channelProjectId">
                  <option value="">{{ t("messenger.projectNone") }}</option>
                  <option v-for="project in createProjects" :key="project.id" :value="project.id">{{ project.name }}</option>
                </select>
              </label>
              <label class="messenger__check">
                <input v-model="channelProtected" type="checkbox" />
                <span>{{ t("messenger.protectedChat") }}</span>
              </label>
              <p class="messenger__hint">{{ t("messenger.protectedChatHint") }}</p>
              <p class="messenger__label">{{ t("messenger.channelWho") }}</p>
              <label v-for="agent in agents" :key="agent.id" class="messenger__check">
                <input
                  type="checkbox"
                  :checked="channelPicked.includes(agent.id)"
                  @change="toggleChannelAgent(agent.id)"
                />
                <span>{{ agent.name }}</span>
              </label>
              <label>
                <span>{{ t("messenger.capTokensLabel") }}</span>
                <input v-model="channelCapTokens" type="number" min="0" :placeholder="t('messenger.capNone')" />
              </label>
              <label>
                <span>{{ t("messenger.capMoneyLabel") }}</span>
                <input v-model="channelCapMoney" type="number" min="0" step="0.01" :placeholder="t('messenger.capNone')" />
              </label>
              <p v-if="channelError" class="messenger__empty">{{ channelError }}</p>
              <div class="messenger__toolbar">
                <button type="submit" class="messenger__action">{{ t("messenger.channelCreate") }}</button>
                <button type="button" class="messenger__action" @click="closeChannelForm">{{ t("messenger.cancel") }}</button>
              </div>
            </form>

            <template v-if="visibleFavorites.length > 0">
              <p class="messenger__label">{{ t("messenger.favorites") }}</p>
              <MessengerRow
                v-for="row in visibleFavorites"
                :key="`fav:${row.kind}:${row.id}`"
                nested
                :kind="row.kind === 'channel' ? 'channel' : 'chat'"
                :title="row.title || t('messenger.untitled')"
                :preview="recentRowDetail(row)"
                :time="rowTime(row.updatedAt)"
                :pinned="row.pinned"
                :project-color="projectMarkColor(recentProjectId(row))"
                :project-name="projectMarkName(recentProjectId(row))"
                :busy="sessionIsBusy(recentSessionId(row))"
                :status="replyStatus(recentSessionId(row))"
                :reply="replyKind(recentSessionId(row))"
                :selecting="selecting"
                :selected="selectedKeys.includes(rowKey(row.kind, row.id))"
                :can-delete="true"
                @open="chooseRow(row)"
                @toggle="toggleSelected(rowKey(row.kind, row.id))"
                @select="selectFrom(rowKey(row.kind, row.id))"
                @favorite="row.kind === 'session' ? toggleFavoriteSession(row.id, row.pinned) : toggleFavoriteRoom(rooms.find((item) => item.id === row.id)!)"
                @move="askRelocateRow('move', row)"
                @copy="askRelocateRow('copy', row)"
                @remove="askDelete([rowKey(row.kind, row.id)], row.title || t('messenger.untitled'), row.kind === 'channel')"
              />
            </template>

            <template v-if="listGroup !== LIST_GROUP_NONE">
              <p v-if="homeListItems.length === 0" class="messenger__empty">{{ t(listFilterOn ? "messenger.searchEmpty" : "messenger.emptyChats") }}</p>
              <template v-for="group in homeGroups" :key="group.key">
                <p class="messenger__label">{{ group.title }}</p>
                <template v-for="item in group.items" :key="item.tag === 'recent' ? `recent:${item.row.kind}:${item.row.id}` : `${item.tag}:${item.room.id}`">
                  <MessengerRow
                    v-if="item.tag === 'recent'"
                    nested
                    :kind="item.row.kind === 'channel' ? 'channel' : 'chat'"
                    :title="item.row.title || t('messenger.untitled')"
                    :preview="recentRowDetail(item.row)"
                    :time="rowTime(item.row.updatedAt)"
                    :pinned="item.row.pinned"
                    :project-color="projectMarkColor(recentProjectId(item.row))"
                    :project-name="projectMarkName(recentProjectId(item.row))"
                    :busy="sessionIsBusy(recentSessionId(item.row))"
                    :status="replyStatus(recentSessionId(item.row))"
                    :reply="replyKind(recentSessionId(item.row))"
                    :selecting="selecting"
                    :selected="selectedKeys.includes(rowKey(item.row.kind, item.row.id))"
                    :can-delete="true"
                    @open="chooseRow(item.row)"
                    @toggle="toggleSelected(rowKey(item.row.kind, item.row.id))"
                    @select="selectFrom(rowKey(item.row.kind, item.row.id))"
                    @favorite="item.row.kind === 'session' ? toggleFavoriteSession(item.row.id, item.row.pinned) : toggleFavoriteRoom(rooms.find((room) => room.id === item.row.id)!)"
                    @move="askRelocateRow('move', item.row)"
                    @copy="askRelocateRow('copy', item.row)"
                    @remove="askDelete([rowKey(item.row.kind, item.row.id)], item.row.title || t('messenger.untitled'), item.row.kind === 'channel')"
                  />
                  <MessengerRow
                    v-else
                    nested
                    :kind="item.tag === 'channel' ? 'channel' : 'chat'"
                    :title="item.room.title"
                    :preview="serverRowDetail(item.room)"
                    :time="rowTime(item.room.updatedAt || Date.now())"
                    :pinned="false"
                    :project-color="projectMarkColor(item.room.projectId)"
                    :project-name="projectMarkName(item.room.projectId)"
                    :busy="sessionIsBusy(peopleRoomSessionId(item.room.id))"
                    :status="replyStatus(peopleRoomSessionId(item.room.id))"
                    :reply="replyKind(peopleRoomSessionId(item.room.id))"
                    :selecting="selecting"
                    :selected="selectedKeys.includes(rowKey('server', item.room.id))"
                    :can-delete="canManageChannel()"
                    :can-favorite="false"
                    @open="openPeopleRoom(item.room)"
                    @toggle="toggleSelected(rowKey('server', item.room.id))"
                    @select="selectFrom(rowKey('server', item.room.id))"
                    @move="askRelocateServer('move', item.room)"
                    @copy="askRelocateServer('copy', item.room)"
                    @remove="askDelete([rowKey('server', item.room.id)], item.room.title, item.tag === 'channel')"
                  />
                </template>
              </template>
            </template>

            <div v-if="firstRun" class="messenger__first">
              <p>{{ t("messenger.firstRun") }}</p>
              <button type="button" class="messenger__action messenger__action--primary" data-list="connect" @click="emit('openConnections')">
                {{ t("messenger.connect") }}
              </button>
            </div>
            <template v-else-if="listGroup === LIST_GROUP_NONE">
            <p class="messenger__label">{{ t("messenger.recentChats") }}</p>
            <p v-if="visibleFavorites.length === 0 && visibleRecent.length === 0 && visibleServerChannels.length === 0" class="messenger__empty">
              {{ t(listFilterOn ? "messenger.searchEmpty" : "messenger.emptyChats") }}
            </p>
            <MessengerRow
              v-for="row in visibleRecent"
              :key="`recent:${row.kind}:${row.id}`"
              nested
              :kind="row.kind === 'channel' ? 'channel' : 'chat'"
              :title="row.title || t('messenger.untitled')"
              :preview="recentRowDetail(row)"
              :time="rowTime(row.updatedAt)"
              :pinned="row.pinned"
              :project-color="projectMarkColor(recentProjectId(row))"
              :project-name="projectMarkName(recentProjectId(row))"
              :busy="sessionIsBusy(recentSessionId(row))"
              :status="replyStatus(recentSessionId(row))"
              :reply="replyKind(recentSessionId(row))"
              :selecting="selecting"
              :selected="selectedKeys.includes(rowKey(row.kind, row.id))"
              :can-delete="true"
              @open="chooseRow(row)"
              @toggle="toggleSelected(rowKey(row.kind, row.id))"
              @select="selectFrom(rowKey(row.kind, row.id))"
              @favorite="row.kind === 'session' ? toggleFavoriteSession(row.id, row.pinned) : toggleFavoriteRoom(rooms.find((item) => item.id === row.id)!)"
              @move="askRelocateRow('move', row)"
              @copy="askRelocateRow('copy', row)"
              @remove="askDelete([rowKey(row.kind, row.id)], row.title || t('messenger.untitled'), row.kind === 'channel')"
            />
            <MessengerRow
              v-for="room in visibleServerChannels"
              :key="`server:${room.id}`"
              nested
              kind="channel"
              :title="room.title"
              :preview="serverRowDetail(room)"
              :time="rowTime(room.updatedAt || Date.now())"
              :pinned="false"
              :project-color="projectMarkColor(room.projectId)"
              :project-name="projectMarkName(room.projectId)"
              :busy="sessionIsBusy(peopleRoomSessionId(room.id))"
              :status="replyStatus(peopleRoomSessionId(room.id))"
              :reply="replyKind(peopleRoomSessionId(room.id))"
              :selecting="selecting"
              :selected="selectedKeys.includes(rowKey('server', room.id))"
              :can-delete="canManageChannel()"
              :can-favorite="false"
              @open="openPeopleRoom(room)"
              @toggle="toggleSelected(rowKey('server', room.id))"
              @select="selectFrom(rowKey('server', room.id))"
              @move="askRelocateServer('move', room)"
              @copy="askRelocateServer('copy', room)"
              @remove="askDelete([rowKey('server', room.id)], room.title, true)"
            />
            </template>
            <template v-if="filterPlaceId && filterPlaceId !== LOCAL_PLACE_ID">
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
              <template v-if="listGroup === LIST_GROUP_NONE">
              <p class="messenger__label">{{ t("messenger.peopleRooms") }}</p>
              <MessengerRow
                v-for="room in visibleServerPeopleRooms.filter((item) => matchesProjectId(item.projectId, filterProject))"
                :key="`people:${room.id}`"
                nested
                kind="chat"
                :title="room.title"
                :preview="serverRowDetail(room)"
                :time="rowTime(room.updatedAt || Date.now())"
                :pinned="false"
                :project-color="projectMarkColor(room.projectId)"
                :project-name="projectMarkName(room.projectId)"
                :busy="sessionIsBusy(peopleRoomSessionId(room.id))"
                :status="replyStatus(peopleRoomSessionId(room.id))"
                :reply="replyKind(peopleRoomSessionId(room.id))"
                :selecting="selecting"
                :selected="selectedKeys.includes(rowKey('server', room.id))"
                :can-delete="canManageChannel()"
                :can-favorite="false"
                @open="openPeopleRoom(room)"
                @toggle="toggleSelected(rowKey('server', room.id))"
                @select="selectFrom(rowKey('server', room.id))"
                @move="askRelocateServer('move', room)"
                @copy="askRelocateServer('copy', room)"
                @remove="askDelete([rowKey('server', room.id)], room.title, false)"
              />
              </template>
              <button
                v-if="canCreatePeopleRoom"
                type="button"
                class="messenger__action"
                @click="openChannelCreate(); roomForm = true; channelProjectId = ''"
              >
                {{ t("messenger.newRoom") }}
              </button>
            </template>
            <template v-if="filterPlaceId">
              <p class="messenger__label">{{ t("messenger.contacts") }}</p>
              <p v-if="agents.length === 0" class="messenger__empty">{{ t("messenger.emptyContacts") }}</p>
              <button
                v-for="agent in agents"
                :key="agent.id"
                type="button"
                class="messenger__row messenger__row--nested"
                @click="openChatForm(agent.id)"
              >
                <span>{{ agent.name }}</span>
                <small>{{ t("messenger.startChat") }}</small>
              </button>
            </template>
        </template>

        <template v-else>
          <template v-if="path.level === 'place'">
            <form v-if="projectForm" class="messenger__form" @submit.prevent="createPlaceProject">
              <label>
                <span>{{ t("messenger.places") }}</span>
                <select v-model="createPlaceId" @change="onCreatePlaceChange">
                  <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
                </select>
              </label>
              <label>
                <span>{{ t("messenger.projectName") }}</span>
                <input v-model="projectTitle" type="text" />
              </label>
              <p v-if="projectError" class="messenger__empty">{{ projectError }}</p>
              <div class="messenger__toolbar">
                <button type="submit" class="messenger__action">{{ t("messenger.projectCreate") }}</button>
                <button type="button" class="messenger__action" @click="projectForm = false; projectTitle = ''; projectError = ''">{{ t("messenger.cancel") }}</button>
              </div>
            </form>
            <div class="messenger__toolbar">
              <button v-if="!inviteOpen" type="button" class="messenger__action" @click="inviteOpen = true; issueOpen = false">
                {{ t("messenger.acceptInvite") }}
              </button>
              <button
                v-if="canIssue && !issueOpen"
                type="button"
                class="messenger__action"
                @click="issueOpen = true; inviteOpen = false; invitePlaceId = path.placeId || null"
              >
                {{ t("messenger.issueInvite") }}
              </button>
            </div>
            <InviteAccept
              v-if="inviteOpen"
              :actor="{ ...actor, memberId: peopleSelf?.id || LOCAL_PERSON_ID }"
              :acceptor-name="peopleSelf?.name || t('messenger.you')"
              :place-title="placeTitleOf"
              @close="inviteOpen = false"
              @accepted="onInviteAccepted"
            />
            <InviteIssue
              v-if="issueOpen && issuePlaceId && issueCanIssue"
              :actor="{ ...issueActor, memberId: peopleSelf?.id || undefined }"
              :place-id="issuePlaceId"
              :channels="issueChannels"
              :chats="issueChats"
              :projects="issueProjects"
              :agents="agents"
              @close="closeIssue"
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
          <p v-if="visiblePlaceChannels.length === 0 && visiblePlaceServerChannels.length === 0" class="messenger__empty">{{ t("messenger.emptyChannels") }}</p>
          <template v-if="listGroup !== LIST_GROUP_NONE">
            <template v-for="group in placeChannelGroups" :key="`channel:${group.key}`">
              <p class="messenger__label">{{ group.title }}</p>
              <template v-for="item in group.items" :key="item.room.id">
                <MessengerRow
                  v-if="item.tag === 'local'"
                  nested
                  kind="channel"
                  :title="item.room.title"
                  :preview="localRowDetail(item.room.placeId, item.room.sessionId, item.room)"
                  :time="rowTime(item.room.updatedAt)"
                  :pinned="item.room.pinned === true"
                  :project-color="projectMarkColor(channelProjectIdOf(item.room))"
                  :project-name="projectMarkName(channelProjectIdOf(item.room))"
                  :busy="sessionIsBusy(item.room.sessionId)"
                  :status="replyStatus(item.room.sessionId)"
                  :reply="replyKind(item.room.sessionId)"
                  :selecting="selecting"
                  :selected="selectedKeys.includes(rowKey('channel', item.room.id))"
                  :can-delete="true"
                  @open="openChannel(item.room)"
                  @toggle="toggleSelected(rowKey('channel', item.room.id))"
                  @select="selectFrom(rowKey('channel', item.room.id))"
                  @favorite="toggleFavoriteRoom(item.room)"
                  @move="askRelocateChannel('move', item.room)"
                  @copy="askRelocateChannel('copy', item.room)"
                  @remove="askDelete([rowKey('channel', item.room.id)], item.room.title, true)"
                />
                <MessengerRow
                  v-else
                  nested
                  kind="channel"
                  :title="item.room.title"
                  :preview="serverRowDetail(item.room)"
                  :time="rowTime(item.room.updatedAt || Date.now())"
                  :pinned="false"
                  :project-color="projectMarkColor(item.room.projectId)"
                  :project-name="projectMarkName(item.room.projectId)"
                  :busy="sessionIsBusy(peopleRoomSessionId(item.room.id))"
                  :status="replyStatus(peopleRoomSessionId(item.room.id))"
                  :reply="replyKind(peopleRoomSessionId(item.room.id))"
                  :selecting="selecting"
                  :selected="selectedKeys.includes(rowKey('server', item.room.id))"
                  :can-delete="canManageChannel()"
                  :can-favorite="false"
                  @open="openPeopleRoom(item.room)"
                  @toggle="toggleSelected(rowKey('server', item.room.id))"
                  @select="selectFrom(rowKey('server', item.room.id))"
                  @move="askRelocateServer('move', item.room)"
                  @copy="askRelocateServer('copy', item.room)"
                  @remove="askDelete([rowKey('server', item.room.id)], item.room.title, true)"
                />
              </template>
            </template>
          </template>
          <template v-else>
          <MessengerRow
            v-for="room in visiblePlaceChannels"
            :key="room.id"
            nested
            kind="channel"
            :title="room.title"
            :preview="localRowDetail(room.placeId, room.sessionId, room)"
            :time="rowTime(room.updatedAt)"
            :pinned="room.pinned === true"
            :project-color="projectMarkColor(channelProjectIdOf(room))"
            :project-name="projectMarkName(channelProjectIdOf(room))"
            :busy="sessionIsBusy(room.sessionId)"
            :status="replyStatus(room.sessionId)"
            :reply="replyKind(room.sessionId)"
            :selecting="selecting"
            :selected="selectedKeys.includes(rowKey('channel', room.id))"
            :can-delete="true"
            @open="openChannel(room)"
            @toggle="toggleSelected(rowKey('channel', room.id))"
            @select="selectFrom(rowKey('channel', room.id))"
            @favorite="toggleFavoriteRoom(room)"
            @move="askRelocateChannel('move', room)"
            @copy="askRelocateChannel('copy', room)"
            @remove="askDelete([rowKey('channel', room.id)], room.title, true)"
          />
          <MessengerRow
            v-for="room in visiblePlaceServerChannels"
            :key="room.id"
            nested
            kind="channel"
            :title="room.title"
            :preview="serverRowDetail(room)"
            :time="rowTime(room.updatedAt || Date.now())"
            :pinned="false"
            :project-color="projectMarkColor(room.projectId)"
            :project-name="projectMarkName(room.projectId)"
            :busy="sessionIsBusy(peopleRoomSessionId(room.id))"
            :status="replyStatus(peopleRoomSessionId(room.id))"
            :reply="replyKind(peopleRoomSessionId(room.id))"
            :selecting="selecting"
            :selected="selectedKeys.includes(rowKey('server', room.id))"
            :can-delete="canManageChannel()"
            :can-favorite="false"
            @open="openPeopleRoom(room)"
            @toggle="toggleSelected(rowKey('server', room.id))"
            @select="selectFrom(rowKey('server', room.id))"
            @move="askRelocateServer('move', room)"
            @copy="askRelocateServer('copy', room)"
            @remove="askDelete([rowKey('server', room.id)], room.title, true)"
          />
          </template>

          <template v-if="path.level === 'place' && path.placeId !== LOCAL_PLACE_ID && listGroup === LIST_GROUP_NONE">
            <p class="messenger__label">{{ t("messenger.peopleRooms") }}</p>
            <MessengerRow
              v-for="room in visibleServerPeopleRooms"
              :key="room.id"
              nested
              kind="chat"
              :title="room.title"
              :preview="serverRowDetail(room)"
              :time="rowTime(room.updatedAt || Date.now())"
              :pinned="false"
              :project-color="projectMarkColor(room.projectId)"
              :project-name="projectMarkName(room.projectId)"
              :busy="sessionIsBusy(peopleRoomSessionId(room.id))"
              :status="replyStatus(peopleRoomSessionId(room.id))"
              :reply="replyKind(peopleRoomSessionId(room.id))"
              :selecting="selecting"
              :selected="selectedKeys.includes(rowKey('server', room.id))"
              :can-delete="canManageChannel()"
              :can-favorite="false"
              @open="openPeopleRoom(room)"
              @toggle="toggleSelected(rowKey('server', room.id))"
              @select="selectFrom(rowKey('server', room.id))"
              @move="askRelocateServer('move', room)"
              @copy="askRelocateServer('copy', room)"
              @remove="askDelete([rowKey('server', room.id)], room.title, false)"
            />
            <button
              v-if="canCreatePeopleRoom"
              type="button"
              class="messenger__action"
              @click="openChannelCreate(); roomForm = true"
            >
              {{ t("messenger.newRoom") }}
            </button>
          </template>

          <form
            v-if="(canCreateChannel || canCreatePeopleRoom) && channelForm"
            class="messenger__form"
            @submit.prevent="createLocalChannel"
          >
              <label>
                <span>{{ t("messenger.channelName") }}</span>
                <input
                  v-model="channelTitle"
                  type="text"
                  :placeholder="roomForm ? t('messenger.roomTitle') : t('messenger.channelTitle')"
                />
              </label>
              <label>
                <span>{{ t("messenger.places") }}</span>
                <select v-model="createPlaceId" @change="onCreatePlaceChange">
                  <option v-for="place in feed.places" :key="place.id" :value="place.id">{{ place.title }}</option>
                </select>
              </label>
              <label class="messenger__check">
                <input v-model="channelProtected" type="checkbox" />
                <span>{{ t("messenger.protectedChat") }}</span>
              </label>
              <p class="messenger__hint">{{ t("messenger.protectedChatHint") }}</p>
              <label v-if="!roomForm">
                <span>{{ t("messenger.channelProject") }}</span>
                <select v-model="channelProjectId">
                  <option value="">{{ t("messenger.projectNone") }}</option>
                  <option v-for="project in createProjects" :key="project.id" :value="project.id">{{ project.name }}</option>
                </select>
              </label>
            <p class="messenger__label">{{ t("messenger.channelWho") }}</p>
            <label v-for="agent in agents" :key="agent.id" class="messenger__check">
              <input
                type="checkbox"
                :checked="channelPicked.includes(agent.id)"
                @change="toggleChannelAgent(agent.id)"
              />
              <span>{{ agent.name }}</span>
            </label>
            <label>
              <span>{{ t("messenger.capTokensLabel") }}</span>
              <input v-model="channelCapTokens" type="number" min="0" :placeholder="t('messenger.capNone')" />
            </label>
            <label>
              <span>{{ t("messenger.capMoneyLabel") }}</span>
              <input v-model="channelCapMoney" type="number" min="0" step="0.01" :placeholder="t('messenger.capNone')" />
            </label>
            <p v-if="channelError" class="messenger__empty">{{ channelError }}</p>
            <div class="messenger__toolbar">
              <button type="submit" class="messenger__action">
                {{ roomForm ? t("messenger.roomCreate") : t("messenger.channelCreate") }}
              </button>
              <button type="button" class="messenger__action" @click="closeChannelForm">{{ t("messenger.cancel") }}</button>
            </div>
          </form>

          <p class="messenger__label">{{ t("messenger.chats") }}</p>
          <p v-if="listGroup === LIST_GROUP_NONE ? visiblePlaceSessions.length === 0 : placeChatItems.length === 0" class="messenger__empty">{{ t("messenger.emptyChats") }}</p>
          <template v-if="listGroup !== LIST_GROUP_NONE">
            <template v-for="group in placeChatGroups" :key="`chat:${group.key}`">
              <p class="messenger__label">{{ group.title }}</p>
              <template v-for="item in group.items" :key="item.tag === 'session' ? item.session.id : item.room.id">
                <MessengerRow
                  v-if="item.tag === 'session'"
                  nested
                  kind="chat"
                  :title="item.session.title || t('messenger.untitled')"
                  :preview="localRowDetail(sessionPlaceId(item.session) ?? LOCAL_PLACE_ID, item.session.id)"
                  :time="rowTime(item.session.updatedAt)"
                  :pinned="item.session.pinned === true"
                  :project-color="projectMarkColor(item.session.projectId)"
                  :project-name="projectMarkName(item.session.projectId)"
                  :busy="sessionIsBusy(item.session.id)"
                  :status="replyStatus(item.session.id)"
                  :reply="replyKind(item.session.id)"
                  :selecting="selecting"
                  :selected="selectedKeys.includes(rowKey('session', item.session.id))"
                  :can-delete="true"
                  @open="chooseSession(item.session)"
                  @toggle="toggleSelected(rowKey('session', item.session.id))"
                  @select="selectFrom(rowKey('session', item.session.id))"
                  @favorite="toggleFavoriteSession(item.session.id, item.session.pinned === true)"
                  @move="askRelocateSession('move', item.session)"
                  @copy="askRelocateSession('copy', item.session)"
                  @remove="askDelete([rowKey('session', item.session.id)], item.session.title || t('messenger.untitled'), false)"
                />
                <MessengerRow
                  v-else
                  nested
                  kind="chat"
                  :title="item.room.title"
                  :preview="serverRowDetail(item.room)"
                  :time="rowTime(item.room.updatedAt || Date.now())"
                  :pinned="false"
                  :project-color="projectMarkColor(item.room.projectId)"
                  :project-name="projectMarkName(item.room.projectId)"
                  :busy="sessionIsBusy(peopleRoomSessionId(item.room.id))"
                  :status="replyStatus(peopleRoomSessionId(item.room.id))"
                  :reply="replyKind(peopleRoomSessionId(item.room.id))"
                  :selecting="selecting"
                  :selected="selectedKeys.includes(rowKey('server', item.room.id))"
                  :can-delete="canManageChannel()"
                  :can-favorite="false"
                  @open="openPeopleRoom(item.room)"
                  @toggle="toggleSelected(rowKey('server', item.room.id))"
                  @select="selectFrom(rowKey('server', item.room.id))"
                  @move="askRelocateServer('move', item.room)"
                  @copy="askRelocateServer('copy', item.room)"
                  @remove="askDelete([rowKey('server', item.room.id)], item.room.title, false)"
                />
              </template>
            </template>
          </template>
          <template v-else>
          <MessengerRow
            v-for="session in visiblePlaceSessions"
            :key="session.id"
            nested
            kind="chat"
            :title="session.title || t('messenger.untitled')"
            :preview="localRowDetail(sessionPlaceId(session) ?? LOCAL_PLACE_ID, session.id)"
            :time="rowTime(session.updatedAt)"
            :pinned="session.pinned === true"
            :project-color="projectMarkColor(session.projectId)"
            :project-name="projectMarkName(session.projectId)"
            :busy="sessionIsBusy(session.id)"
            :status="replyStatus(session.id)"
            :reply="replyKind(session.id)"
            :selecting="selecting"
            :selected="selectedKeys.includes(rowKey('session', session.id))"
            :can-delete="true"
            @open="chooseSession(session)"
            @toggle="toggleSelected(rowKey('session', session.id))"
            @select="selectFrom(rowKey('session', session.id))"
            @favorite="toggleFavoriteSession(session.id, session.pinned === true)"
            @move="askRelocateSession('move', session)"
            @copy="askRelocateSession('copy', session)"
            @remove="askDelete([rowKey('session', session.id)], session.title || t('messenger.untitled'), false)"
          />
          </template>

          <p class="messenger__label">{{ t("messenger.contacts") }}</p>
          <p v-if="agents.length === 0" class="messenger__empty">{{ t("messenger.emptyContacts") }}</p>
          <button
            v-for="agent in agents"
            :key="agent.id"
            type="button"
            class="messenger__row messenger__row--nested"
            @click="openChatForm(agent.id)"
          >
            <span>{{ agent.name }}</span>
            <small>{{ t("messenger.startChat") }}</small>
          </button>
        </template>
        </div>
      </div>

      <div v-if="rosterSheet" class="messenger__sheet">
        <RoomRoster
          :rows="rosterRows"
          :can-add-person="actorCanAddPerson(actor)"
          :channel="rosterChannel"
          :engageable="rosterEngageable"
          :engage-ids="rosterEngage.map((item) => item.memberId)"
          :engage="rosterEngage"
          :room-cap-tokens="rosterCapTokens"
          :room-cap-money="rosterCapMoney"
          :can-manage="actor.status === 'owner' || actor.status === 'admin'"
          :local-people="(listPlaceId ?? LOCAL_PLACE_ID) === LOCAL_PLACE_ID"
          :server-people="Boolean(listPlaceId && listPlaceId !== LOCAL_PLACE_ID)"
          :can-add-own-model="Boolean(openServerRoom && actor.canAddOwnModel)"
          :own-models="ownModels"
          :need-access="Boolean(listPlaceId && listPlaceId !== LOCAL_PLACE_ID)"
          @close="rosterOpen = false"
          @add-person="addChannelPerson"
          @open-person="openServerPerson"
          @toggle-engage="toggleEngage"
          @set-role="setMemberRole"
          @set-limit="setEngageLimit"
          @add-own-model="addOwnModel"
        />
      </div>

      <div v-if="showRoom || chatHeld" v-show="showRoom" class="messenger__main">
        <p v-if="localPersonNote" class="messenger__empty">{{ t("messenger.peopleLocalOnly") }}</p>
        <p v-if="workspaceOff" class="messenger__empty">{{ t("messenger.workspaceOff") }}</p>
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
            :channel-workflow="channelWorkflow"
            :room-open="showRoom"
          />
        </div>
        <ChannelRolesPanel
          v-if="rolesOpen && openChannelRoom"
          :room="openChannelRoom"
          :project="channelProject"
          :members="channelRoleMembers"
          :agents="agents"
          :can-manage="canManageChannel()"
          :can-delegate="canDelegateRole"
          :self-id="peopleSelf?.id || LOCAL_PERSON_ID"
          @saved="reloadShell"
        />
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
      <div v-if="!showRoom && !narrow && !rosterSheet" class="messenger__hint">
        {{ path.level === "home" ? t("messenger.pickPlace") : t("messenger.pickRoom") }}
      </div>

      <div v-if="showRoster && !narrow" class="messenger__side">
        <RoomRoster
          :rows="rosterRows"
          :can-add-person="actorCanAddPerson(actor)"
          :channel="rosterChannel"
          :engageable="rosterEngageable"
          :engage-ids="rosterEngage.map((item) => item.memberId)"
          :engage="rosterEngage"
          :room-cap-tokens="rosterCapTokens"
          :room-cap-money="rosterCapMoney"
          :can-manage="actor.status === 'owner' || actor.status === 'admin'"
          :local-people="(listPlaceId ?? LOCAL_PLACE_ID) === LOCAL_PLACE_ID"
          :server-people="Boolean(listPlaceId && listPlaceId !== LOCAL_PLACE_ID)"
          :can-add-own-model="Boolean(openServerRoom && actor.canAddOwnModel)"
          :own-models="ownModels"
          :need-access="Boolean(listPlaceId && listPlaceId !== LOCAL_PLACE_ID)"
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
    <ConfirmModal
      :open="pendingDelete !== null"
      :title="pendingDelete?.many ? t('messenger.deleteManyTitle') : pendingDelete?.channel ? t('messenger.deleteChannelTitle', { title: pendingDelete?.title ?? '' }) : t('messenger.deleteChatTitle', { title: pendingDelete?.title ?? '' })"
      :message="pendingDelete?.many ? t('messenger.deleteManyText') : pendingDelete?.channel ? t('messenger.deleteChannelText') : t('messenger.deleteChatText')"
      :confirm-label="t('messenger.delete')"
      :cancel-label="t('messenger.cancel')"
      @confirm="confirmDelete"
      @cancel="pendingDelete = null"
    />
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
  overflow: hidden;
  min-height: 0;
}
.messenger__list-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.messenger__fold-list {
  flex: none;
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
}
.messenger__fold-list:hover,
.messenger__fold-list:focus-visible {
  color: var(--text);
  background: var(--panel-2);
}
[dir="rtl"] .messenger__fold-list svg {
  transform: scaleX(-1);
}
.messenger__body--split .messenger__list {
  width: 300px;
  flex: 0 0 300px;
  border-inline-end: 1px solid var(--border);
  background: var(--panel);
}
.messenger__body--split .messenger__list--collapsed {
  width: 44px;
  flex-basis: 44px;
  align-items: center;
  padding-inline: 8px;
}
.messenger__list--collapsed .messenger__fold-list {
  align-self: center;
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
  font-size: 15px;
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
.messenger__project .messenger__row,
.messenger__project select {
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
  align-items: stretch;
  gap: 6px;
  padding: 4px;
}
.messenger__relocate {
  position: sticky;
  top: 0;
  z-index: 5;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  margin-bottom: 4px;
}
.messenger__check {
  display: flex;
  flex-direction: row;
  justify-content: flex-start;
  gap: 8px;
  align-items: center;
  width: auto;
  margin: 0;
  color: var(--text);
  cursor: pointer;
}
.messenger__check input {
  width: 1rem;
  height: 1rem;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  flex: 0 0 auto;
}
.messenger__action {
  align-self: flex-start;
  border: 1px solid var(--border);
  background: var(--panel-2);
  color: var(--text);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
}
.messenger__action--primary {
  border-color: transparent;
  background: var(--accent);
  color: #fff;
}
.messenger__action--primary:disabled {
  opacity: 0.5;
}
.messenger__first {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin: auto 0;
  padding: 16px;
  color: var(--muted);
  text-align: center;
}
.messenger__first p {
  margin: 0;
}
.messenger__first .messenger__action {
  align-self: center;
  padding: 10px 18px;
  font-size: 15px;
}
.list-filter__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.list-filter__chip {
  border: 1px solid var(--border);
  border-radius: 99px;
  background: var(--panel-2);
  color: var(--text);
  padding: 6px 12px;
  font-size: 13px;
}
.list-filter__chip.is-on {
  border-color: var(--accent);
  color: var(--accent);
}
.list-filter__link {
  align-self: flex-start;
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 4px 0;
  font-size: 14px;
  text-align: start;
}
.messenger__toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
}
.messenger__heading {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.messenger__caption {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}
.messenger__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}
.messenger__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.messenger__form label.messenger__check {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  width: auto;
}
.list-tools {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  min-width: 0;
}
.list-tools--lead,
.list-tools--lead .list-search {
  width: auto;
}
.list-tools--lead .list-search {
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.list-search {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
}
.list-select {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
}
.list-select__count {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--muted);
  font-size: 12px;
}
.list-search__icon:disabled {
  opacity: 0.45;
  cursor: default;
}
.list-select__delete {
  color: #e5484d;
}
.list-search__create {
  position: relative;
  flex: 0 0 auto;
}
.list-search__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  cursor: pointer;
}
.list-search__icon.is-on {
  border-color: var(--accent);
  color: var(--accent);
}
.list-search__field {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--muted);
}
.list-search__field input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
}
.list-search__menu {
  position: absolute;
  top: calc(100% + 4px);
  inset-inline-start: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
}
.list-search__menu button {
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: start;
  padding: 8px;
  font: inherit;
  cursor: pointer;
}
.list-search__menu button:disabled {
  color: var(--muted);
  cursor: default;
}
</style>
