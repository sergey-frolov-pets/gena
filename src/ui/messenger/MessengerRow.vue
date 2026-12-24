<script setup lang="ts">
/**
 * Строка чата или канала: значок типа, название, место и состав, время и меню.
 * В режиме выбора строка только отмечается.
 */
import { computed, nextTick, ref } from "vue";
import { useLocale } from "@/i18n";

/** Запас у края списка, чтобы пункт меню не оказался за обрезом. */
const MENU_CLIP_GAP_PX = 8;
const CLIPPING_OVERFLOW = new Set(["auto", "scroll", "hidden", "clip"]);

/** Значки из согласованного макета списка. */
const ROW_MARK = {
  chat: "💬",
  channel: "📢",
} as const;

const props = withDefaults(
  defineProps<{
    kind: keyof typeof ROW_MARK;
    title: string;
    preview: string;
    time: string;
    pinned: boolean;
    selecting: boolean;
    selected: boolean;
    canDelete: boolean;
    canFavorite?: boolean;
    nested?: boolean;
    projectColor?: string;
    projectName?: string;
    busy?: boolean;
    status?: string;
    reply?: "" | "unanswered" | "unread";
    /** Число сообщений в конце второй строки. Нет числа — счётчик не показывается. */
    messageCount?: number;
  }>(),
  { canFavorite: true, nested: false, projectColor: "", projectName: "", busy: false, status: "", reply: "" },
);

const emit = defineEmits<{
  open: [];
  toggle: [];
  favorite: [];
  remove: [];
  move: [];
  copy: [];
}>();

const { t } = useLocale();
const menuOpen = ref(false);
const menuUp = ref(false);
const rowEl = ref<HTMLElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);

const mark = computed(() => ROW_MARK[props.kind]);
const kindLabel = computed(() =>
  props.kind === "channel" ? t("messenger.kindChannel") : t("messenger.kindChat"),
);
const rowLabel = computed(() => {
  const parts = [`${kindLabel.value}: ${props.title}`];
  if (props.projectName) parts.push(`${t("project.ofChat")}: ${props.projectName}`);
  if (props.busy) parts.push(t("messenger.replying"));
  if (props.status) parts.push(props.status);
  if (typeof props.messageCount === "number") parts.push(String(props.messageCount));
  return parts.join(". ");
});
const projectTitle = computed(() =>
  props.projectName ? `${t("project.ofChat")}: ${props.projectName}` : "",
);

function onRow(): void {
  if (props.selecting) emit("toggle");
  else emit("open");
}

function pick(action: "open" | "favorite" | "move" | "copy" | "remove"): void {
  menuOpen.value = false;
  menuUp.value = false;
  if (action === "open") emit("open");
  if (action === "favorite") emit("favorite");
  if (action === "move") emit("move");
  if (action === "copy") emit("copy");
  if (action === "remove") emit("remove");
}

/** Нижняя граница ближайшего контейнера, который обрезает меню. */
function clipBottom(node: HTMLElement): number {
  let current: HTMLElement | null = node.parentElement;
  let bottom = window.innerHeight;
  while (current) {
    const style = window.getComputedStyle(current);
    if (CLIPPING_OVERFLOW.has(style.overflowY) || CLIPPING_OVERFLOW.has(style.overflow)) {
      bottom = Math.min(bottom, current.getBoundingClientRect().bottom);
    }
    current = current.parentElement;
  }
  return bottom - MENU_CLIP_GAP_PX;
}

async function toggleMenu(): Promise<void> {
  menuOpen.value = !menuOpen.value;
  menuUp.value = false;
  if (!menuOpen.value) return;
  await nextTick();
  const menu = menuEl.value;
  const row = rowEl.value;
  if (!menu || !row) return;
  if (menu.getBoundingClientRect().bottom <= clipBottom(row)) return;
  menuUp.value = true;
  await nextTick();
  menuEl.value?.scrollIntoView({ block: "nearest" });
}
</script>

<template>
  <div
    ref="rowEl"
    class="messenger-row"
    :class="{
      'is-nested': nested,
      'is-selected': selected,
      'is-unanswered': reply === 'unanswered',
      'is-unread': reply === 'unread',
    }"
  >
    <label v-if="selecting" class="messenger-row__pick">
      <input type="checkbox" :checked="selected" @change="emit('toggle')" />
    </label>
    <button
      type="button"
      class="messenger-row__main"
      :aria-label="rowLabel"
      @click="onRow"
    >
      <span class="messenger-row__mark" :class="{ 'is-busy': busy }" aria-hidden="true">{{ mark }}</span>
      <span class="messenger-row__body">
        <span class="messenger-row__title">
          <span
            v-if="projectColor"
            class="messenger-row__project"
            :style="{ background: projectColor }"
            :title="projectTitle"
            aria-hidden="true"
          />
          <span class="messenger-row__name">{{ title }}</span>
        </span>
        <span class="messenger-row__preview">
          <span class="messenger-row__detail">{{ preview }}</span>
          <span v-if="typeof messageCount === 'number'" class="messenger-row__count">{{ messageCount }}</span>
        </span>
        <span v-if="status" class="messenger-row__status">{{ status }}</span>
      </span>
    </button>
    <button
      v-if="canFavorite !== false && !selecting"
      type="button"
      class="messenger-row__pin"
      :class="{ 'is-on': pinned }"
      :aria-label="pinned ? t('messenger.unpin') : t('messenger.pin')"
      :aria-pressed="pinned"
      @click="emit('favorite')"
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 17v5" />
        <path d="M8 3h8l-1 7 3 3H6l3-3z" />
      </svg>
    </button>
    <span class="messenger-row__time">{{ time }}</span>
    <div v-if="!selecting" class="messenger-row__menu">
      <button
        type="button"
        class="messenger-row__more"
        :aria-label="t('messenger.rowMenu')"
        :aria-expanded="menuOpen"
        @click="toggleMenu"
      >
        ···
      </button>
      <div v-if="menuOpen" ref="menuEl" class="messenger-row__actions" :class="{ 'is-up': menuUp }" role="menu">
        <button type="button" role="menuitem" @click="pick('open')">{{ t("messenger.open") }}</button>
        <button v-if="canFavorite !== false" type="button" role="menuitem" @click="pick('favorite')">
          {{ pinned ? t("messenger.unpin") : t("messenger.pin") }}
        </button>
        <button type="button" role="menuitem" @click="pick('move')">{{ t("messenger.move") }}</button>
        <button type="button" role="menuitem" @click="pick('copy')">{{ t("messenger.copy") }}</button>
        <button v-if="canDelete" type="button" role="menuitem" class="is-danger" @click="pick('remove')">
          {{ t("messenger.delete") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.messenger-row {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
}
.messenger-row.is-nested {
  padding-inline-start: 8px;
}
.messenger-row.is-unanswered {
  background: var(--reply-unanswered);
}
.messenger-row.is-unread {
  background: var(--reply-unread);
}
.messenger-row.is-selected,
.messenger-row.is-selected .messenger-row__main {
  background: var(--panel-2);
}
.messenger-row__pick {
  display: inline-flex;
  align-items: center;
  margin: 0;
}
.messenger-row__main {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 6px 4px;
  text-align: start;
}
.messenger-row__mark {
  font-size: 15px;
  line-height: 1;
}
/* Медленное мигание, пока агент или модель готовит ответ. */
.messenger-row__mark.is-busy {
  animation: messenger-mark-blink 2s ease-in-out infinite;
}
@keyframes messenger-mark-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.28;
  }
}
@media (prefers-reduced-motion: reduce) {
  .messenger-row__mark.is-busy {
    animation: none;
    opacity: 1;
  }
}
.messenger-row__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.messenger-row__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.messenger-row__project {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.messenger-row__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.25;
}
.messenger-row__preview,
.messenger-row__status,
.messenger-row__time {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.25;
}
.messenger-row__status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messenger-row__pin {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 0;
}
.messenger-row__pin.is-on {
  color: var(--accent);
}
.messenger-row__preview {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}
.messenger-row__detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messenger-row__count {
  flex: none;
  margin-inline-start: auto;
}
.messenger-row__time {
  flex: none;
}
.messenger-row__menu {
  position: relative;
  flex: none;
}
.messenger-row__more {
  border: 0;
  background: transparent;
  padding: 6px 4px;
  color: var(--muted);
}
.messenger-row__actions {
  position: absolute;
  inset-inline-end: 0;
  top: 100%;
  z-index: 4;
  display: flex;
  flex-direction: column;
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
}
.messenger-row__actions.is-up {
  top: auto;
  bottom: 100%;
}
.messenger-row__actions button {
  border: 0;
  background: transparent;
  text-align: start;
  padding: 6px 8px;
}
.messenger-row__actions .is-danger {
  color: var(--danger);
}
</style>
