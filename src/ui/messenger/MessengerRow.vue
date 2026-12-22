<script setup lang="ts">
/**
 * Строка чата или канала: значок типа, название, место и состав, время и меню.
 * В режиме выбора строка только отмечается.
 */
import { computed, ref } from "vue";
import { useLocale } from "@/i18n";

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
  }>(),
  { canFavorite: true, nested: false },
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

const mark = computed(() => ROW_MARK[props.kind]);
const kindLabel = computed(() =>
  props.kind === "channel" ? t("messenger.kindChannel") : t("messenger.kindChat"),
);

function onRow(): void {
  if (props.selecting) emit("toggle");
  else emit("open");
}

function pick(action: "open" | "favorite" | "move" | "copy" | "remove"): void {
  menuOpen.value = false;
  if (action === "open") emit("open");
  if (action === "favorite") emit("favorite");
  if (action === "move") emit("move");
  if (action === "copy") emit("copy");
  if (action === "remove") emit("remove");
}
</script>

<template>
  <div class="messenger-row" :class="{ 'is-nested': nested, 'is-selected': selected }">
    <label v-if="selecting" class="messenger-row__pick">
      <input type="checkbox" :checked="selected" @change="emit('toggle')" />
    </label>
    <button
      type="button"
      class="messenger-row__main"
      :aria-label="`${kindLabel}: ${title}`"
      @click="onRow"
    >
      <span class="messenger-row__mark" aria-hidden="true">{{ mark }}</span>
      <span class="messenger-row__body">
        <span class="messenger-row__title">{{ title }}</span>
        <span class="messenger-row__preview">{{ preview }}</span>
      </span>
      <span class="messenger-row__time">{{ time }}</span>
    </button>
    <div v-if="!selecting" class="messenger-row__menu">
      <button
        type="button"
        class="messenger-row__more"
        :aria-label="t('messenger.rowMenu')"
        :aria-expanded="menuOpen"
        @click="menuOpen = !menuOpen"
      >
        ···
      </button>
      <div v-if="menuOpen" class="messenger-row__actions" role="menu">
        <button type="button" role="menuitem" @click="pick('open')">{{ t("messenger.open") }}</button>
        <button v-if="canFavorite !== false" type="button" role="menuitem" @click="pick('favorite')">
          {{ pinned ? t("messenger.unfavorite") : t("messenger.favorite") }}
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
  grid-template-columns: 22px minmax(0, 1fr) auto;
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
.messenger-row__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.messenger-row__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
}
.messenger-row__preview,
.messenger-row__time {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.25;
}
.messenger-row__preview {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
