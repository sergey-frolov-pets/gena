/**
 * Переключатель активного проекта в шапке чата.
 *
 * Кнопка-чип показывает, где мы находимся: «Без проекта» или имя проекта с
 * цветной точкой. В списке — все проекты со счётчиком диалогов, пункт «Без
 * проекта» и переход в историю, где проектами управляют.
 *
 * Компонент ничего не сохраняет: выбор уходит наверх событием `select`.
 */
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useLocale } from "@/i18n";
import { clampShiftX } from "@/lib/popover-clamp";
import { colorOfProject, projectColors } from "@/lib/project-color";
import type { Project } from "@/storage/types";

const props = defineProps<{
  projects: Project[];
  activeId: string | null;
  /** Диалогов в проекте: подпись строки в списке. */
  counts: Record<string, number>;
  /** Диалогов без проекта — отдельная строка «Без проекта». */
  looseCount: number;
  /**
   * Чип показывает проект открытого диалога, а не фильтр списка: выбор строки
   * переносит диалог в проект. Фильтр по проектам живёт в панели истории.
   */
  chatMode?: boolean;
  /** Название открытого диалога — для подсказки в меню. */
  chatTitle?: string;
  /**
   * Подключения к серверам Gena. Серверный диалог создаётся выбором серверного
   * проекта или строки «сервер без проекта» — отдельной кнопки в шапке нет.
   */
  servers?: { id: string; name: string }[];
  /**
   * Серверный черновик: диалога ещё нет, но первая реплика уйдёт на этот
   * сервер. Чип показывает «Без проекта» и сервер второй строкой.
   */
  chatServer?: string;
}>();

const emit = defineEmits<{
  select: [id: string | null];
  /** Новый диалог на сервере: проект (если выбран) и сам сервер. */
  server: [payload: { serverId: string; projectId: string | null }];
  all: [];
  create: [];
  /** Правка активного проекта: имя, цвет, описание, контекст. */
  edit: [];
}>();

const { t } = useLocale();
const open = ref(false);
const rootEl = ref<HTMLElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);
const shiftX = ref(0);


const active = computed(() => props.projects.find((project) => project.id === props.activeId) ?? null);
const label = computed(() => active.value?.name ?? t("project.none"));
const color = computed(() => (active.value ? colorOfProject(active.value) : "currentColor"));
const description = computed(() => {
  const own = active.value?.description ?? "";
  if (own) return own;
  // Проект на сервере или серверный черновик: в чипе видно, где будет диалог.
  const server = active.value ? serverNameOf(active.value) : (props.chatServer ?? "");
  return server ? `⇅ ${server}` : "";
});

/** Имя сервера проекта: в меню понятнее стрелки, на каком сервере живёт диалог. */
function serverNameOf(project: { serverId?: string }): string {
  if (!project.serverId) return "";
  return props.servers?.find((server) => server.id === project.serverId)?.name ?? "";
}

const sorted = computed(() =>
  [...props.projects].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
);

const colorMap = computed(() => projectColors(props.projects));

function place(): void {
  const menu = menuEl.value;
  if (!menu) return;
  const rect = menu.getBoundingClientRect();
  shiftX.value = clampShiftX({ left: rect.left, right: rect.right }, window.innerWidth);
}

function toggle(): void {
  open.value = !open.value;
  if (open.value) void Promise.resolve().then(place);
}

function close(): void {
  open.value = false;
}

function choose(id: string | null): void {
  close();
  emit("select", id);
}

function onAll(): void {
  close();
  emit("all");
}

function onCreate(): void {
  close();
  emit("create");
}

function onEdit(): void {
  close();
  emit("edit");
}

function onServer(serverId: string): void {
  close();
  emit("server", { serverId, projectId: null });
}

function onDocPointer(event: PointerEvent): void {
  const root = rootEl.value;
  if (!root || !open.value) return;
  if (!root.contains(event.target as Node)) close();
}

function onKey(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    close();
    event.stopPropagation();
  }
}

watch(open, (value) => {
  if (value) {
    document.addEventListener("pointerdown", onDocPointer);
    window.addEventListener("resize", place);
  } else {
    document.removeEventListener("pointerdown", onDocPointer);
    window.removeEventListener("resize", place);
    shiftX.value = 0;
  }
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointer);
  window.removeEventListener("resize", place);
});
</script>

<template>
  <div ref="rootEl" class="psw" @keydown="onKey">
    <button
      type="button"
      class="psw__chip"
      :class="{ 'is-open': open, 'is-empty': !active }"
      :aria-label="(props.chatMode ? t('project.ofChat') : t('project.title')) + ': ' + label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      @click="toggle"
    >
      <span class="psw__dot" :style="{ background: color }" aria-hidden="true"></span>
      <span class="psw__text">
        <span class="psw__name">{{ label }}</span>
        <span v-if="description" class="psw__desc">{{ description }}</span>
      </span>
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
    <button
      v-if="active"
      type="button"
      class="psw__edit"
      :title="t('project.editTitle')"
      :aria-label="t('project.editTitle')"
      @click.stop="onEdit"
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 20h4l10-10-4-4L4 16v4z" />
      </svg>
    </button>
    <div
      v-if="open"
      ref="menuEl"
      class="psw__menu"
      role="listbox"
      :aria-label="t('project.title')"
      :style="{ transform: `translateX(${shiftX}px)` }"
    >
      <div v-if="props.chatMode" class="psw__hint" role="none">
        {{ t("project.ofChat") }}<template v-if="props.chatTitle"> · {{ props.chatTitle }}</template>
      </div>
      <button
        type="button"
        class="psw__row"
        role="option"
        :aria-selected="activeId === null"
        :class="{ 'is-active': activeId === null }"
        @click="choose(null)"
      >
        <span class="psw__dot psw__dot--none" aria-hidden="true"></span>
        <span class="psw__row-name">{{ t("project.none") }}</span>
        <!-- Серверный черновик: диалог появится на сервере с первой репликой. -->
        <span v-if="props.chatServer && activeId === null" class="psw__server">⇅ {{ props.chatServer }}</span>
        <span class="psw__count">{{ looseCount }}</span>
      </button>
      <button
        v-for="project in sorted"
        :key="project.id"
        type="button"
        class="psw__row"
        role="option"
        :aria-selected="project.id === activeId"
        :class="{ 'is-active': project.id === activeId }"
        @click="choose(project.id)"
      >
        <span class="psw__dot" :style="{ background: colorMap.get(project.id) }" aria-hidden="true"></span>
        <span class="psw__row-name">{{ project.name }}</span>
        <!-- Серверный проект: диалог уйдёт на сервер, подписываем сервер. -->
        <span v-if="project.serverId" class="psw__server">⇅ {{ serverNameOf(project) }}</span>
        <span class="psw__count">{{ counts[project.id] ?? 0 }}</span>
      </button>
      <!-- Серверы: диалог создаётся там же, где и обычный — выбором строки. -->
      <template v-if="servers && servers.length">
        <div class="psw__sep" role="separator"></div>
        <button
          v-for="server in servers"
          :key="server.id"
          type="button"
          class="psw__row"
          role="option"
          :aria-selected="false"
          @click="onServer(server.id)"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3.5" y="4" width="17" height="6" rx="1.6" />
            <rect x="3.5" y="14" width="17" height="6" rx="1.6" />
            <path d="M7 7h.01M7 17h.01" />
          </svg>
          <span class="psw__row-name">{{ t("project.serverNone") }}</span>
          <span class="psw__count">{{ server.name }}</span>
        </button>
      </template>
      <div class="psw__sep" role="separator"></div>
      <button
        v-if="active"
        type="button"
        class="psw__row psw__row--action"
        @click="onEdit"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 20h4l10-10-4-4L4 16v4z" />
        </svg>
        <span class="psw__row-name">{{ t("project.editTitle") }}</span>
      </button>
      <button type="button" class="psw__row psw__row--action" @click="onCreate">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span class="psw__row-name">{{ t("project.new") }}</span>
      </button>
      <button type="button" class="psw__row psw__row--action" @click="onAll">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h10" />
        </svg>
        <span class="psw__row-name">{{ t("project.all") }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.psw {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 42vw;
}

.psw__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-width: 30vw;
}

.psw__desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  line-height: 1.2;
  color: var(--muted, #6b7280);
}

.psw__edit {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--panel-2, transparent);
  color: var(--muted, #6b7280);
  cursor: pointer;
}

.psw__edit:hover,
.psw__edit:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.psw__edit:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.psw__chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel-2, transparent);
  color: inherit;
  font: inherit;
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
}

.psw__chip:hover,
.psw__chip.is-open {
  border-color: var(--accent);
}

.psw__chip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.psw__chip.is-empty {
  color: var(--muted, #6b7280);
}

.psw__dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.psw__dot--none {
  border: 1px dashed currentColor;
  background: transparent;
}

.psw__name,
.psw__row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Метка серверного проекта в строке списка: диалог создаётся на сервере. */
.psw__server {
  flex: 0 0 auto;
  font-size: 0.72rem;
  color: var(--muted);
}

.psw__menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 40;
  min-width: 220px;
  max-width: min(320px, calc(100vw - 16px));
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel, #fff);
  box-shadow: 0 12px 32px rgb(0 0 0 / 18%);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.psw__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.psw__row:hover,
.psw__row.is-active {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.psw__row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.psw__row-name {
  flex: 1;
  min-width: 0;
}

.psw__count {
  flex: none;
  font-size: 11px;
  color: var(--muted, #6b7280);
  font-variant-numeric: tabular-nums;
}

.psw__row--action {
  color: var(--muted, #4b5563);
}

/* Заголовок меню: чей проект выбираем — диалога или весь список. */
.psw__hint {
  padding: 4px 8px 2px;
  color: var(--muted, #6b7280);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.psw__sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--line);
}

@media (prefers-reduced-motion: no-preference) {
  .psw__menu {
    animation: psw-in 120ms ease-out;
  }

  @keyframes psw-in {
    from {
      opacity: 0;
    }
  }
}
</style>
