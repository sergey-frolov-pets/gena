/**
 * Скорость озвучки одним меню: кнопка «1.0× ▾», внутри — переключатель
 * «озвучивать сразу» и список скоростей.
 *
 * Раньше это были две отдельные кнопки в шапке (динамик и список), и они
 * занимали место рядом с самим динамиком озвучки. Теперь настройка живёт
 * в одном выпадающем меню: сверху — режим, ниже — скорость.
 *
 * Компонент ничего не хранит: значения приходят сверху и уходят событиями.
 */
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Текущая скорость: 1, 1.25, 1.5 … */
  rate: number;
  /** Доступные скорости — порядок задаёт вызывающий. */
  rates: readonly number[];
  /** Озвучивать ответ сразу после получения. */
  autoSpeak: boolean;
}>();

const emit = defineEmits<{
  "update:rate": [value: number];
  "update:auto-speak": [value: boolean];
}>();

const { t } = useLocale();
const open = ref(false);
const rootEl = ref<HTMLElement | null>(null);

const label = computed(() => `${props.rate}×`);

function toggle(): void {
  open.value = !open.value;
}

function chooseRate(rate: number): void {
  emit("update:rate", rate);
  open.value = false;
}

function toggleAuto(): void {
  emit("update:auto-speak", !props.autoSpeak);
}

/** Клик мимо меню закрывает его — как у остальных мини-меню в шапке. */
function onOutside(event: Event): void {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && rootEl.value?.contains(target)) return;
  open.value = false;
}

function onKey(event: KeyboardEvent): void {
  if (event.key === "Escape" && open.value) {
    event.stopPropagation();
    open.value = false;
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", onOutside);
  document.addEventListener("keydown", onKey);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onOutside);
  document.removeEventListener("keydown", onKey);
});
</script>

<template>
  <div ref="rootEl" class="srm">
    <button
      type="button"
      class="srm__chip"
      :class="{ 'is-open': open, 'is-on': autoSpeak }"
      :aria-label="t('chat.speechRate') + ': ' + label"
      aria-haspopup="true"
      :aria-expanded="open"
      :title="t('chat.speechRate')"
      @click="toggle"
    >
      <span class="srm__chip-text">{{ label }}</span>
      <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
    <div v-if="open" class="srm__menu" role="group" :aria-label="t('chat.speechRate')">
      <button
        type="button"
        class="srm__row srm__row--toggle"
        role="switch"
        :aria-checked="autoSpeak"
        @click="toggleAuto"
      >
        <span class="srm__row-name">{{ t("chat.autoSpeak") }}</span>
        <span class="srm__switch" :class="{ 'is-on': autoSpeak }" aria-hidden="true">
          <span class="srm__knob"></span>
        </span>
      </button>
      <div class="srm__sep" role="separator"></div>
      <button
        v-for="item in rates"
        :key="item"
        type="button"
        class="srm__row"
        role="menuitemradio"
        :aria-checked="item === rate"
        :class="{ 'is-active': item === rate }"
        @click="chooseRate(item)"
      >
        <span class="srm__row-name">{{ item }}×</span>
        <svg
          v-if="item === rate"
          viewBox="0 0 24 24"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m5 13 4 4 10-10" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.srm {
  position: relative;
  display: inline-flex;
}

.srm__chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 0.82rem;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.srm__chip:hover,
.srm__chip.is-open {
  background: var(--panel-2);
}

/* Авто-озвучка включена: чип помечен, чтобы режим был виден без раскрытия. */
.srm__chip.is-on {
  border-color: var(--accent, #4c8dff);
  color: var(--accent, #4c8dff);
}

.srm__menu {
  position: absolute;
  top: calc(100% + 6px);
  inset-inline-end: 0;
  z-index: 40;
  min-width: 190px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--panel);
  box-shadow: 0 12px 28px rgb(0 0 0 / 18%);
}

.srm__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.srm__row:hover {
  background: var(--panel-2);
}

.srm__row.is-active {
  font-weight: 600;
}

.srm__row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.srm__switch {
  position: relative;
  flex: none;
  width: 32px;
  height: 18px;
  border-radius: 999px;
  background: var(--border);
  transition: background 0.15s ease;
}

.srm__switch.is-on {
  background: var(--accent, #4c8dff);
}

.srm__knob {
  position: absolute;
  top: 2px;
  inset-inline-start: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s ease;
}

.srm__switch.is-on .srm__knob {
  transform: translateX(14px);
}

.srm__sep {
  height: 1px;
  margin: 4px 2px;
  background: var(--border);
}
</style>
