<script setup lang="ts">
/**
 * Оболочка мессенджера: последние, место, комната и крошки.
 * Лента и композер остаются в ChatView.
 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { activeSessionId, agents, clearMessages, sessions, sessionsLoaded, setActiveProject, setActiveServer } from "@/lib/app/store";
import { listAllMessages, listProjects, listRooms, listServers } from "@/storage/db";
import type { Message, Project, Session } from "@/storage/types";
import type { GenaServer } from "@/domain/session";
import type { Room } from "@/domain/messenger/room";
import { recentFeed, type RecentRow } from "@/domain/messenger/recent";
import { searchLocal, type SearchHit } from "@/domain/messenger/search";
import { HOME_PATH, openPlace, openRoom, shellBack, type ShellPath } from "@/domain/messenger/nav";
import { LOCAL_PLACE_ID, placeOfSession } from "@/domain/messenger/place";
import { placeIdOfProject } from "@/domain/messenger/place";
import { useLocale } from "@/i18n";

const { t } = useLocale();

const NARROW_QUERY = "(max-width: 720px)";

const path = ref<ShellPath>({ ...HOME_PATH });
const narrow = ref(false);
const servers = ref<GenaServer[]>([]);
const projects = ref<Project[]>([]);
const rooms = ref<Room[]>([]);
const allMessages = ref<Message[]>([]);
const query = ref("");
const startNew = ref(false);
const preferAgentId = ref<string | null>(null);
const chatInstance = ref(0);

let narrowQuery: MediaQueryList | null = null;

function syncNarrow(): void {
  narrow.value = narrowQuery?.matches ?? false;
}

async function reloadShell(): Promise<void> {
  const [nextServers, nextProjects, nextRooms, nextMessages] = await Promise.all([
    listServers(),
    listProjects(),
    listRooms(),
    listAllMessages(),
  ]);
  servers.value = nextServers;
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
  void reloadShell();
});

onUnmounted(() => {
  narrowQuery?.removeEventListener("change", syncNarrow);
});

watch(sessionsLoaded, (loaded) => {
  if (loaded) void reloadShell();
});

const feed = computed(() =>
  recentFeed(sessions.value, rooms.value, servers.value, t("messenger.localPlace")),
);

const hits = computed(() => searchLocal(sessions.value, allMessages.value, query.value));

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

const placeSessions = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  return sessions.value.filter((session) => sessionPlaceId(session) === placeId);
});

const placeProjects = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  return projects.value.filter((project) => placeIdOfProject(project) === placeId);
});

const placeChannels = computed(() => {
  const placeId = path.value.placeId;
  if (!placeId) return [];
  return rooms.value.filter((room) => room.kind === "channel" && room.placeId === placeId);
});

const showList = computed(() => !narrow.value || path.value.level !== "room");
const showChat = computed(() => path.value.level === "room");

function sessionPlaceId(session: Session): string | null {
  const place = placeOfSession(session);
  if (place.kind === "local") return LOCAL_PLACE_ID;
  return place.placeId;
}

function rowMeta(row: RecentRow): string {
  if (row.place.kind === "local") return t("messenger.localPlace");
  if (!row.place.placeId) return t("messenger.placeUnknown");
  return servers.value.find((server) => server.id === row.place.placeId)?.name || t("messenger.placeUnknown");
}

function goBack(): void {
  path.value = shellBack(path.value);
  startNew.value = false;
  preferAgentId.value = null;
  clearMessages();
}

function choosePlace(placeId: string): void {
  path.value = openPlace(placeId);
  query.value = "";
}

function chooseSession(session: Session): void {
  const placeId = sessionPlaceId(session) ?? LOCAL_PLACE_ID;
  setActiveServer(session.serverRef ?? null);
  startNew.value = false;
  preferAgentId.value = session.agentId;
  chatInstance.value += 1;
  path.value = openRoom(placeId, session.id, session.title || t("messenger.untitled"));
}

function chooseRow(row: RecentRow): void {
  if (row.kind === "channel") {
    choosePlace(row.place.kind === "local" ? LOCAL_PLACE_ID : row.place.placeId || LOCAL_PLACE_ID);
    return;
  }
  const session = sessions.value.find((item) => item.id === row.id);
  if (session) chooseSession(session);
}

function chooseHit(hit: SearchHit): void {
  const session = sessions.value.find((item) => item.id === hit.sessionId);
  if (session) chooseSession(session);
}

function openProject(project: Project): void {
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
  startNew.value = true;
  preferAgentId.value = agentId;
  chatInstance.value += 1;
  const title = projectId
    ? projects.value.find((project) => project.id === projectId)?.name || t("messenger.newChat")
    : t("messenger.newChat");
  path.value = openRoom(placeId, null, title);
}

const chatKey = computed(() => `chat:${chatInstance.value}`);

watch(activeSessionId, (id) => {
  if (!id || path.value.level !== "room") return;
  const session = sessions.value.find((item) => item.id === id);
  if (!session) return;
  path.value = {
    ...path.value,
    sessionId: id,
    roomTitle: session.title || t("messenger.untitled"),
  };
});

watch(
  sessions,
  (list) => {
    const id = path.value.sessionId;
    if (!id || path.value.level !== "room") return;
    const session = list.find((item) => item.id === id);
    if (!session) return;
    const title = session.title || t("messenger.untitled");
    if (title !== path.value.roomTitle) path.value = { ...path.value, roomTitle: title };
  },
  { deep: true },
);
</script>

<template>
  <section
    class="messenger"
    :class="`messenger--${placeKind}`"
    :data-level="path.level"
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
    </header>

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
            <template v-if="feed.favorites.length > 0">
              <p class="messenger__label">{{ t("messenger.favorites") }}</p>
              <button
                v-for="row in feed.favorites"
                :key="`fav:${row.kind}:${row.id}`"
                type="button"
                class="messenger__row"
                @click="chooseRow(row)"
              >
                <span>{{ row.title || t("messenger.untitled") }}</span>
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
              class="messenger__row"
              @click="chooseRow(row)"
            >
              <span>{{ row.title || t("messenger.untitled") }}</span>
              <small>{{ rowMeta(row) }}</small>
            </button>

            <p class="messenger__label">{{ t("messenger.places") }}</p>
            <button
              v-for="place in feed.places"
              :key="place.id"
              type="button"
              class="messenger__row"
              @click="choosePlace(place.id)"
            >
              <span>{{ place.title }}</span>
            </button>
          </template>
        </template>

        <template v-else>
          <p class="messenger__label">{{ t("messenger.channels") }}</p>
          <button
            v-for="room in placeChannels"
            :key="room.id"
            type="button"
            class="messenger__row"
          >
            <span>{{ room.title }}</span>
          </button>

          <p class="messenger__label">{{ t("messenger.projects") }}</p>
          <button
            v-for="project in placeProjects"
            :key="project.id"
            type="button"
            class="messenger__row"
            @click="openProject(project)"
          >
            <span>{{ project.name }}</span>
          </button>

          <p class="messenger__label">{{ t("messenger.chats") }}</p>
          <button
            v-for="session in placeSessions"
            :key="session.id"
            type="button"
            class="messenger__row"
            :class="{ 'is-on': session.id === path.sessionId }"
            @click="chooseSession(session)"
          >
            <span>{{ session.title || t("messenger.untitled") }}</span>
          </button>

          <p class="messenger__label">{{ t("messenger.contacts") }}</p>
          <button
            v-for="agent in agents"
            :key="agent.id"
            type="button"
            class="messenger__row"
            @click="startChat(agent.id)"
          >
            <span>{{ agent.name }}</span>
          </button>
        </template>
      </div>

      <div v-if="showChat" class="messenger__chat">
        <slot
          name="chat"
          :session-id="path.sessionId"
          :start-new="startNew"
          :agent-id="preferAgentId"
          :chat-key="chatKey"
        />
      </div>
      <div v-else-if="!narrow" class="messenger__hint">
        {{ path.level === "home" ? t("messenger.pickPlace") : t("messenger.pickRoom") }}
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
.messenger__back {
  border: 0;
  background: transparent;
  padding: 2px 6px;
  font-size: 18px;
  line-height: 18px;
}
.messenger__path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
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
.messenger__body:not(.messenger__body--split) .messenger__list {
  flex: 1 1 auto;
}
.messenger__chat {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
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
.messenger__row small {
  color: var(--muted);
}
.messenger__row.is-on {
  background: var(--panel-2);
}
</style>
