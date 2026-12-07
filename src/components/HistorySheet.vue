<script setup lang="ts">
/**
 * Лист истории диалогов: поиск, фильтр по агенту, пин, дублирование, удаление.
 *
 * Компонент только рисует и фильтрует. Список `sessions` — все диалоги без
 * деления по агенту (решение Сергея, 22.11.2026): нужный агент выбирается
 * чипами. Открытие, пин, копия и удаление — события наружу, там стор.
 *
 * Монтируется постоянно, панель скрывается по `open`: иначе поиск и фильтр
 * сбрасывались бы при каждом закрытии.
 */

import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useAgentFilter } from "@/composables/useAgentFilter";
import { projectColors } from "@/lib/project/project-color";
import { shortProjectName } from "@/domain/project-label";
import { visibleSessions } from "@/lib/session/session-list";
import { collectTags } from "@/lib/session/session-tags";
import { agentRequiresTokens, type PrivacyAwareAgent } from "@/lib/tokens/agent-lock";
import { useLocale } from "@/i18n";
import { summaryIsFresh } from "@/lib/context/summary";
import type { Project, Session } from "@/storage/types";

const props = defineProps<{
  /** Панель открыта. */
  open: boolean;
  /** Все диалоги. */
  sessions: Session[];
  /** Все агенты — для подписей строк и чипов фильтра, и для замка защиты. */
  agents: (PrivacyAwareAgent & { id: string; name: string })[];
  /** Подключения к серверам Gena — чтобы подписать, где лежит диалог. */
  servers: { id: string; name: string }[];
  /** Открытый диалог. */
  activeId: string | null;
  /** Диалоги, где агент отвечает или ждёт очереди. */
  busyIds: Set<string>;
  /** Проекты — для фильтра-чипов и точки в строке. */
  projects?: Project[];
  /** Активный проект: его чип подсвечен, как «свой» раздел. */
  activeProjectId?: string | null;
}>();

const emit = defineEmits<{
  close: [];
  /** Открыть диалог. */
  pick: [id: string];
  pin: [session: Session];
  duplicate: [session: Session];
  /** Запрошено удаление — подтверждение спрашивает вызывающий. */
  delete: [id: string];
  title: [title: string];
  /** Запрошено редактирование тегов — диалог спрашивает вызывающий. */
  tags: [session: Session];
  /** Сжать диалог в саммари (локально, без сети). */
  summary: [session: Session];
  /** Отправить диалог на сервер Gena. */
  upload: [session: Session];
  /** Создать проект — модалку открывает вызывающий. */
  createProject: [];
  /** Править проект — модалку открывает вызывающий. */
  editProject: [id: string];
  /** Диалог переносят в проект (`null` — «Без проекта»). */
  moveProject: [payload: { sessionId: string; projectId: string | null }];
}>();

const { t } = useLocale();

/** Поиск по названию — живёт здесь, чтобы не сбрасываться при закрытии. */
const query = ref("");

// --- Меню строки ⋮ -------------------------------------------------------
// Строка держит быстрые кнопки (теги, саммари, пин, копия, отправка), а
// редкие действия — переименование, перенос в проект, удаление — в меню.

/** Диалог, у которого открыто меню. */
const menuFor = ref<string | null>(null);
/** Внутри меню раскрыт список проектов для переноса. */
const menuProjectPick = ref(false);
/** Меню не помещается вниз — раскрываем вверх. */
const menuUp = ref(false);

function closeMenu(): void {
  menuFor.value = null;
  menuProjectPick.value = false;
}

const MENU_HEIGHT = 220;

function toggleMenu(id: string, event: MouseEvent): void {
  if (menuFor.value === id) {
    closeMenu();
    return;
  }
  // Лист истории — скролл-контейнер: меню у нижней строки иначе обрежется.
  const button = event.currentTarget as HTMLElement | null;
  const sheet = button?.closest(".chat-panel__sheet");
  const bottom = sheet?.getBoundingClientRect().bottom ?? window.innerHeight;
  menuUp.value = (button?.getBoundingClientRect().bottom ?? 0) + MENU_HEIGHT > bottom;
  menuFor.value = id;
  menuProjectPick.value = false;
}

function pickRename(session: Session): void {
  closeMenu();
  emit("title", session.title);
}

function pickDelete(session: Session): void {
  closeMenu();
  emit("delete", session.id);
}

function moveTo(session: Session, projectId: string | null): void {
  closeMenu();
  if ((session.projectId ?? null) === projectId) return;
  emit("moveProject", { sessionId: session.id, projectId });
}

function onMenuOutside(event: PointerEvent): void {
  if (!menuFor.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("[data-session-menu]")) return;
  closeMenu();
}

function onMenuEscape(event: KeyboardEvent): void {
  if (event.key === "Escape" && menuFor.value) closeMenu();
}

/** Список прокрутили — меню «уезжает» от своей строки, закрываем. */
function onMenuScroll(): void {
  if (menuFor.value) closeMenu();
}

onMounted(() => {
  document.addEventListener("pointerdown", onMenuOutside, true);
  document.addEventListener("scroll", onMenuScroll, true);
  window.addEventListener("keydown", onMenuEscape);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onMenuOutside, true);
  document.removeEventListener("scroll", onMenuScroll, true);
  window.removeEventListener("keydown", onMenuEscape);
});

// Лист закрыли — меню не должно «ждать» следующего открытия.
watch(
  () => props.open,
  (open) => {
    if (!open) closeMenu();
  },
);

const {
  filter: agentFilter,
  agentsInUse,
  filtered: sessionsOfAgent,
} = useAgentFilter(
  computed(() => props.sessions),
  computed(() => props.agents),
);

/** Фильтр по тегу: живёт здесь же, пропавший тег снимает фильтр. */
const tagFilter = ref("");

/** Фильтр по агенту + поиск, закреплённые сверху, дальше — свежие первыми. */
const filteredSessions = computed<Session[]>(() =>
  visibleSessions(sessionsOfAgent.value, query.value, tagFilter.value),
);

/** Фильтр по проекту: undefined — все, null — без проекта, строка — id. */
const projectFilter = ref<string | null | undefined>(undefined);

/** Фильтр по серверу: "" — все, "local" — только на устройстве, иначе id сервера. */
const serverFilter = ref<string>("");

/** Серверы, у которых есть диалоги: пустой чип никому не нужен. */
const serverChips = computed(() =>
  props.servers.filter((server) =>
    props.sessions.some((session) => (session.serverRef ?? "") === server.id),
  ),
);

const projectChips = computed(() =>
  [...(props.projects ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
);

const colorMap = computed(() => projectColors(props.projects ?? []));

/**
 * Проект, выбранный в шапке, — это и фильтр истории: лист открывается сразу
 * на диалогах этого проекта. «Без проекта» в шапке фильтр не включает
 * (иначе список схлопнулся бы до пустых диалогов) — для этого есть чип в листе.
 */
watch(
  () => props.activeProjectId,
  (id) => {
    projectFilter.value = id ?? undefined;
    // Проект на сервере держит и историю этого сервера: выбрал серверный
    // проект — лист показывает диалоги того же сервера, как локальный проект.
    const project = id ? props.projects?.find((item) => item.id === id) : null;
    serverFilter.value = project?.serverId ?? "";
  },
  { immediate: true },
);

/** Фильтр по серверу — до проекта: «только этот сервер» и «только этот проект». */
const serverFiltered = computed<Session[]>(() => {
  const filter = serverFilter.value;
  if (!filter) return filteredSessions.value;
  if (filter === "local") {
    return filteredSessions.value.filter((session) => !session.serverId && !session.serverRef);
  }
  return filteredSessions.value.filter((session) => (session.serverRef ?? "") === filter);
});

const projectFiltered = computed<Session[]>(() => {
  const filter = projectFilter.value;
  if (filter === undefined) return serverFiltered.value;
  return serverFiltered.value.filter((session) => (session.projectId ?? null) === filter);
});

/** Точка проекта в строке: цвет и подсказка. */
function rowProject(session: Session): { id: string; name: string; color: string } | null {
  if (!session.projectId) return null;
  const project = props.projects?.find((item) => item.id === session.projectId);
  if (!project) return null;
  return { id: project.id, name: project.name, color: colorMap.value.get(project.id) ?? "" };
}

/** Теги, которые есть у диалогов, — для чипов фильтра. */
const tagsInUse = computed(() => collectTags(props.sessions));

watch(tagsInUse, (list) => {
  if (tagFilter.value && !list.includes(tagFilter.value)) tagFilter.value = "";
});

watch(projectChips, (list) => {
  const filter = projectFilter.value;
  if (typeof filter === "string" && !list.some((project) => project.id === filter)) {
    projectFilter.value = undefined;
  }
});

// Сервер убрали из подключений — фильтр по нему снимаем, иначе список пуст.
watch(serverChips, (list) => {
  const filter = serverFilter.value;
  if (filter && filter !== "local" && !list.some((server) => server.id === filter)) {
    serverFilter.value = "";
  }
});


/** Имя агента для строки истории (у каждой сессии своё). */
function agentNameOf(id: string): string {
  return props.agents.find((agent) => agent.id === id)?.name?.trim() || t("chat.agent");
}

/** Зелёная кнопка: саммари есть и покрывает текущее число сообщений. */
function summaryFresh(session: Session): boolean {
  return summaryIsFresh(session.summary, session.messageCount ?? 0);
}

/**
 * Диалог в защищённом режиме: флаг записи или требование подключения.
 * Агент в режиме `tokens` закрывает все свои диалоги, даже если у самой сессии
 * флага нет — в истории это должно быть видно так же, как в открытом чате.
 */
function isProtectedRow(session: Session): boolean {
  if (session.tokenMode) return true;
  return agentRequiresTokens(props.agents.find((agent) => agent.id === session.agentId));
}

/**
 * Имя сервера, на котором лежит диалог. Нет `serverRef` (записи до 27.11.2026)
 * или сервер удалён из справочника — просто не подписываем вторую строку.
 */
function serverNameOf(session: Session): string {
  if (!session.serverId || !session.serverRef) return "";
  return props.servers.find((server) => server.id === session.serverRef)?.name?.trim() || "";
}

/** Подпись значка сервера: имя по наведению, если подключение ещё известно. */
function serverTitleOf(session: Session): string {
  const name = serverNameOf(session);
  return name ? t("chat.sessionOnServer", { name }) : t("chat.sessionOnServerUnknown");
}
</script>

<template>
  <div v-if="open" class="chat-panel__sheet-backdrop" @click="emit('close')" />
  <aside
    v-if="open"
    class="chat-panel__sheet"
    role="dialog"
    aria-modal="true"
    :aria-label="t('chat.dialogs')"
  >
    <div class="chat-panel__sheet-head">
      <input
        v-model="query"
        class="chat-panel__search"
        type="search"
        :placeholder="t('chat.searchDialogs')"
        :aria-label="t('chat.searchDialogs')"
      />
      <button
        type="button"
        class="chat-panel__tool"
        v-tip="t('chat.close')"
        :aria-label="t('chat.close')"
        @click="emit('close')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    <div
      v-if="props.servers.length > 0"
      class="chat-panel__filter-chips chat-panel__filter-chips--servers"
      role="group"
      :aria-label="t('chat.filterServer')"
    >
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': !serverFilter }"
        :aria-pressed="!serverFilter"
        @click="serverFilter = ''"
      >
        {{ t("chat.allServers") }}
      </button>
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': serverFilter === 'local' }"
        :aria-pressed="serverFilter === 'local'"
        @click="serverFilter = 'local'"
      >
        {{ t("chat.serverLocal") }}
      </button>
      <button
        v-for="server in serverChips"
        :key="server.id"
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': serverFilter === server.id }"
        :aria-pressed="serverFilter === server.id"
        @click="serverFilter = server.id"
      >
        {{ server.name }}
      </button>
    </div>
    <div class="chat-panel__filter-chips" role="group" :aria-label="t('chat.filterAgent')">
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': !agentFilter }"
        :aria-pressed="!agentFilter"
        @click="agentFilter = ''"
      >
        {{ t("chat.allAgents") }}
      </button>
      <button
        v-for="agent in agentsInUse"
        :key="agent.id"
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': agentFilter === agent.id }"
        :aria-pressed="agentFilter === agent.id"
        @click="agentFilter = agent.id"
      >
        {{ agent.name }}
      </button>
    </div>
    <div class="chat-panel__filter-chips chat-panel__filter-chips--projects" role="group" :aria-label="t('project.title')">
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': projectFilter === undefined }"
        :aria-pressed="projectFilter === undefined"
        @click="projectFilter = undefined"
      >
        {{ t("project.all") }}
      </button>
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': projectFilter === null }"
        :aria-pressed="projectFilter === null"
        @click="projectFilter = null"
      >
        {{ t("project.none") }}
      </button>
      <button
        v-for="project in projectChips"
        :key="project.id"
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': projectFilter === project.id, 'is-own': activeProjectId === project.id }"
        :aria-pressed="projectFilter === project.id"
        @click="projectFilter = project.id"
        @dblclick="emit('editProject', project.id)"
      >
        <span
          class="chat-panel__chip-dot"
          :style="{ background: colorMap.get(project.id) }"
          aria-hidden="true"
        ></span>
        {{ project.name }}
      </button>
      <button
        type="button"
        class="chat-panel__filter-chip chat-panel__filter-chip--add"
        v-tip="t('project.new')"
        :aria-label="t('project.new')"
        @click="emit('createProject')"
      >
        +
      </button>
    </div>
    <div
      v-if="tagsInUse.length > 0"
      class="chat-panel__filter-chips chat-panel__filter-chips--tags"
      role="group"
      :aria-label="t('chat.tags')"
    >
      <button
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': !tagFilter }"
        :aria-pressed="!tagFilter"
        @click="tagFilter = ''"
      >
        {{ t("chat.allTags") }}
      </button>
      <button
        v-for="tag in tagsInUse"
        :key="tag"
        type="button"
        class="chat-panel__filter-chip"
        :class="{ 'is-on': tagFilter === tag }"
        :aria-pressed="tagFilter === tag"
        @click="tagFilter = tag"
      >
        {{ tag }}
      </button>
    </div>
    <p v-if="projectFiltered.length === 0" class="chat-panel__muted">
      {{ t("chat.selectOrCreate") }}
    </p>
    <ul class="chat-panel__session-list">
      <li
        v-for="s in projectFiltered"
        :key="s.id"
        class="chat-panel__session"
        :class="{
          'is-active': s.id === activeId,
          'is-pinned': s.pinned,
          'is-busy': busyIds.has(s.id),
        }"
      >
        <button
          class="chat-panel__session-open"
          type="button"
          v-longpress="() => emit('title', s.title)"
          @click="emit('pick', s.id)"
        >
          <span class="chat-panel__session-main">
            <span class="chat-panel__session-title">
              <span
                v-if="isProtectedRow(s)"
                class="chat-panel__session-lock"
                :title="t('chat.tokenMode')"
                aria-hidden="true"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="11"
                  height="11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="4" y="10" width="16" height="10" rx="2" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                </svg>
              </span>
              <span
                v-if="busyIds.has(s.id) && !rowProject(s)"
                class="chat-panel__busy-dot"
                aria-hidden="true"
              />{{ s.title }}
            </span>
            <span class="chat-panel__session-meta">
              <span
                v-if="rowProject(s)"
                class="chat-panel__row-project"
                :class="{ 'is-busy': busyIds.has(s.id) }"
                :style="{ color: rowProject(s)!.color, '--dot-color': rowProject(s)!.color }"
                :title="t('project.ofChat') + ': ' + rowProject(s)!.name"
                >{{ shortProjectName(rowProject(s)!.name, 18) }}</span
              >
              <span v-if="!agentFilter" class="chat-panel__session-agent">{{ agentNameOf(s.agentId) }}</span>
              <span
                v-if="s.serverRef"
                class="chat-panel__session-server"
                :title="serverTitleOf(s)"
                :aria-label="serverTitleOf(s)"
                role="img"
                >⇅</span
              >
              <span v-if="s.tags && s.tags.length > 0" class="chat-panel__session-tags">
                <span v-for="tag in s.tags" :key="tag" class="chat-panel__session-tag">{{ tag }}</span>
              </span>
            </span>
          </span>
          <span class="chat-panel__session-count">{{ s.messageCount }}</span>
        </button>

        <div class="chat-panel__session-actions">
          <button
            type="button"
            class="chat-panel__action"
            :class="{ 'is-on': s.tags && s.tags.length > 0 }"
            v-tip="t('chat.tagsEditTitle')"
            :aria-label="t('chat.tagsEditTitle')"
            @click="emit('tags', s)"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
              <circle cx="7" cy="7" r="1" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__action"
            :class="{ 'is-fresh': summaryFresh(s) }"
            v-tip="summaryFresh(s) ? t('chat.ctx.summaryOpen') : t('chat.ctx.summarize')"
            :aria-label="summaryFresh(s) ? t('chat.ctx.summaryOpen') : t('chat.ctx.summarize')"
            @click="emit('summary', s)"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6" />
              <path d="M8 13h8M8 17h6M8 9h2" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__action"
            :class="{ 'is-on': s.pinned }"
            v-tip="s.pinned ? t('chat.unpin') : t('chat.pin')"
            :aria-label="s.pinned ? t('chat.unpin') : t('chat.pin')"
            @click="emit('pin', s)"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 17v5" />
              <path d="M9 3h6l-1 6 3 3H7l3-3z" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__action"
            v-tip="t('chat.duplicate')"
            :aria-label="t('chat.duplicate')"
            @click="emit('duplicate', s)"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V5a2 2 0 0 1 2-2h10" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__action"
            v-tip="t('chat.ctx.upload')"
            :aria-label="t('chat.ctx.upload')"
            @click="emit('upload', s)"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 16V4M8 8l4-4 4 4" />
              <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            </svg>
          </button>
          <div class="chat-panel__menu" data-session-menu>
            <button
              type="button"
              class="chat-panel__action"
              :class="{ 'is-on': menuFor === s.id }"
              :aria-expanded="menuFor === s.id"
              :aria-label="t('chat.more')"
              v-tip="t('chat.more')"
              @click="toggleMenu(s.id, $event)"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                <circle cx="12" cy="5" r="1.7" />
                <circle cx="12" cy="12" r="1.7" />
                <circle cx="12" cy="19" r="1.7" />
              </svg>
            </button>
            <div
              v-if="menuFor === s.id"
              class="chat-panel__menu-pop"
              :class="{ 'is-up': menuUp }"
              role="menu"
            >
              <button type="button" class="chat-panel__menu-item" role="menuitem" @click="pickRename(s)">
                {{ t("chat.rename") }}
              </button>
              <button
                type="button"
                class="chat-panel__menu-item"
                role="menuitem"
                :aria-expanded="menuProjectPick"
                @click="menuProjectPick = !menuProjectPick"
              >
                <span class="chat-panel__menu-label">{{ t("project.moveTo") }}</span>
                <span class="chat-panel__menu-arrow" aria-hidden="true">{{ menuProjectPick ? "▴" : "▾" }}</span>
              </button>
              <div v-if="menuProjectPick" class="chat-panel__menu-sub">
                <button type="button" class="chat-panel__menu-item" @click="moveTo(s, null)">
                  <span class="chat-panel__menu-dot is-none" aria-hidden="true" />
                  <span class="chat-panel__menu-label">{{ t("project.none") }}</span>
                  <span v-if="!s.projectId" class="chat-panel__menu-check" aria-hidden="true">✓</span>
                </button>
                <button
                  v-for="p in projects ?? []"
                  :key="p.id"
                  type="button"
                  class="chat-panel__menu-item"
                  @click="moveTo(s, p.id)"
                >
                  <span class="chat-panel__menu-dot" :style="{ background: p.color }" aria-hidden="true" />
                  <span class="chat-panel__menu-label">{{ p.name }}</span>
                  <span v-if="s.projectId === p.id" class="chat-panel__menu-check" aria-hidden="true">✓</span>
                </button>
              </div>
              <button type="button" class="chat-panel__menu-item is-danger" role="menuitem" @click="pickDelete(s)">
                {{ t("chat.deleteDialog") }}
              </button>
            </div>
          </div>
        </div>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
/* --- Лист истории: выезжает справа поверх ленты -------------------------- */
.chat-panel__sheet-backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  background: rgba(0, 0, 0, 0.45);
  animation: gena-fade-in 160ms ease;
}

.chat-panel__sheet {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  z-index: 31;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(92vw, 22rem);
  padding: 10px;
  border-inline-start: 1px solid var(--border);
  background: var(--panel);
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.28);
  overflow-y: auto;
  animation: gena-sheet-in 180ms ease;
}

@keyframes gena-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes gena-sheet-in {
  from {
    transform: translateX(100%);
  }
  to {
    transform: translateX(0);
  }
}

.chat-panel__sheet-head {
  display: flex;
  align-items: center;
  gap: 4px;
}

.chat-panel__search {
  padding: 6px 10px;
}

/* Фильтр истории по агенту: чипы «Все агенты» + те, у кого есть диалоги. */
.chat-panel__filter-chips {
  display: flex;
  gap: 6px;
  margin: 6px 0 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.chat-panel__filter-chips::-webkit-scrollbar {
  display: none;
}

.chat-panel__filter-chip {
  flex: 0 0 auto;
  max-width: 11rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--muted);
  font: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}

.chat-panel__filter-chip.is-on {
  border-color: var(--accent);
  background: var(--panel-2);
  color: var(--text);
  font-weight: 600;
}

/* Агент отвечает (или реплика ждёт очереди) — диалог в списке выделяем жирным. */
.chat-panel__session.is-busy .chat-panel__session-title {
  font-weight: 650;
  color: var(--text);
}

.chat-panel__session-title .chat-panel__busy-dot {
  display: inline-block;
  margin-inline-end: 6px;
  vertical-align: middle;
}

.chat-panel__session-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  text-align: start;
}

/* Проект, агент, сервер и теги — одной строкой под названием: проект цветом,
   агент обычным текстом, сервер ещё тише. Не влезло — обрезаем, не ломаем ряд. */
.chat-panel__session-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.chat-panel__session-agent {
  color: var(--muted);
  font-size: 0.7rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Значок серверного происхождения диалога: имя — в title, не в строке. */
.chat-panel__session-server {
  flex: 0 0 auto;
  font-size: 0.72rem;
  line-height: 1;
  opacity: 0.65;
  cursor: default;
}

/* Теги диалога: мелкие метки в той же строке, после сервера. */
.chat-panel__session-tags {
  display: flex;
  flex: 0 0 auto;
  gap: 3px;
  overflow: hidden;
}

.chat-panel__session-tag {
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--muted);
  font-size: 0.64rem;
  line-height: 1.7;
  white-space: nowrap;
}

/* Второй ряд чипов — теги: отделяем от ряда агентов. */
.chat-panel__filter-chips--tags {
  margin-top: 0;
}

.chat-panel__session-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.chat-panel__session {
  display: flex;
  align-items: center;
  gap: 2px;
}

/* Меню ⋮: якорь — сама строка, панель висит над соседними строками. */
.chat-panel__menu {
  position: relative;
  display: flex;
}

.chat-panel__menu-pop {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  min-width: 200px;
  max-width: 280px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel, var(--surface, #1b1d21));
  box-shadow: 0 14px 34px rgb(0 0 0 / 45%);
}

.chat-panel__menu-pop.is-up {
  top: auto;
  bottom: calc(100% + 4px);
}

.chat-panel__menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
  text-align: left;
  cursor: pointer;
}

.chat-panel__menu-item:hover,
.chat-panel__menu-item:focus-visible {
  background: var(--hover, rgb(255 255 255 / 7%));
  outline: none;
}

.chat-panel__menu-item.is-danger {
  color: var(--danger, #ff6b6b);
}

.chat-panel__menu-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-panel__menu-sub {
  margin: 2px 0;
  padding: 2px 0 2px 4px;
  border-left: 1px solid var(--border);
  max-height: 220px;
  overflow-y: auto;
}

.chat-panel__menu-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.chat-panel__menu-dot.is-none {
  border: 1px solid var(--border);
  background: transparent;
}

.chat-panel__menu-check {
  flex: 0 0 auto;
  color: var(--accent, #6aa9ff);
  font-size: 0.78rem;
}

.chat-panel__menu-arrow {
  color: var(--muted);
  font-size: 0.7rem;
}

.chat-panel__session-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.chat-panel__session:hover .chat-panel__session-actions,
.chat-panel__session:focus-within .chat-panel__session-actions,
.chat-panel__session.is-active .chat-panel__session-actions {
  opacity: 1;
}

@media (hover: none) {
  .chat-panel__session-actions {
    opacity: 1;
  }
}

@media (min-width: 721px) {
  .chat-panel__sheet {
    width: min(26rem, 42vw);
  }
}

@media (max-width: 720px) {
  .chat-panel__sheet {
    padding: 12px 12px calc(12px + env(safe-area-inset-bottom, 0px));
  }
  .chat-panel__session .chat-panel__action {
    width: 36px;
    height: 36px;
  }
}

.chat-panel__session.is-pinned .chat-panel__session-title {
  font-weight: 600;
}

.chat-panel__session .chat-panel__action {
  width: 28px;
  height: 28px;
}

.chat-panel__action.is-danger:hover {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

.chat-panel__action.is-fresh {
  color: var(--ok);
  background: color-mix(in srgb, var(--ok) 14%, transparent);
}

.chat-panel__session-open {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
  text-align: start;
  cursor: pointer;
}

.chat-panel__session-open:hover {
  background: var(--panel-2);
}

.chat-panel__session.is-active .chat-panel__session-open {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.chat-panel__session-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.86rem;
}

/* Замок защищённого режима: та же метка, что на вкладках недавних диалогов. */
.chat-panel__session-lock {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  margin-inline-end: 3px;
  vertical-align: -2px;
  color: var(--accent);
}

.chat-panel__session-count {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: 0.72rem;
}
</style>
