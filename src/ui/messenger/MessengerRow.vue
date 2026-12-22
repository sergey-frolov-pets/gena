<script setup lang="ts">
/**
 * Строка чата или канала: тип, превью, время и меню.
 * В режиме выбора строка только отмечается.
 */
import { ref } from "vue";
import { useLocale } from "@/i18n";

const props = withDefaults(
  defineProps<{
    title: string;
    meta: string;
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
}>();

const { t } = useLocale();
const menuOpen = ref(false);

function onRow(): void {
  if (props.selecting) emit("toggle");
  else emit("open");
}

function pick(action: "open" | "favorite" | "remove"): void {
  menuOpen.value = false;
  if (action === "open") emit("open");
  if (action === "favorite") emit("favorite");
  if (action === "remove") emit("remove");
}
</script>

<template>
  <div class="messenger-row" :class="{ 'is-nested': nested, 'is-selected': selected }">
    <label v-if="selecting" class="messenger-row__pick">
      <input type="checkbox" :checked="selected" @change="emit('toggle')" />
    </label>
    <button type="button" class="messenger-row__main" @click="onRow">
      <span class="messenger-row__top">
        <span class="messenger-row__title">{{ title }}</span>
        <span class="messenger-row__time">{{ time }}</span>
      </span>
      <span class="messenger-row__meta">{{ meta }}</span>
      <span class="messenger-row__preview">{{ preview }}</span>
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
  align-items: flex-start;
  gap: 4px;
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
  margin: 10px 0 0;
}
.messenger-row__main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 8px;
  text-align: start;
}
.messenger-row__top {
  display: flex;
  width: 100%;
  gap: 8px;
  align-items: baseline;
}
.messenger-row__title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messenger-row__time,
.messenger-row__meta,
.messenger-row__preview {
  color: var(--muted);
  font-size: 12px;
}
.messenger-row__preview {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.messenger-row__menu {
  position: relative;
  flex: none;
}
.messenger-row__more {
  border: 0;
  background: transparent;
  padding: 8px 6px;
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
