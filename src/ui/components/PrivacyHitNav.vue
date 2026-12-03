<script setup lang="ts">
/**
 * Навигация по открытым находкам ПД: ‹ N › слева у tokenbar.
 *
 * Сама ничего не считает — count/index приходят снаружи, клики уходят
 * событиями prev/next. При count = 0 остаётся невидимый слот той же
 * высоты, чтобы ряд tokenbar не прыгал при появлении первой находки.
 */
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Сколько открытых находок. */
  count: number;
  /** Индекс текущей (0-based); −1, если активной нет. */
  index: number;
}>();

const emit = defineEmits<{
  prev: [];
  next: [];
}>();

const { t } = useLocale();

/** Кнопки не отбирают фокус у поля ввода — иначе на телефоне прыгает клавиатура. */
function keepFocus(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button")) event.preventDefault();
}
</script>

<template>
  <div
    class="privacy-hit-nav"
    :class="{ 'is-empty': props.count <= 0 }"
    role="group"
    :aria-hidden="props.count <= 0"
    :aria-label="
      props.count > 0
        ? t('chat.privacy.navCount', { current: Math.max(props.index, 0) + 1, count: props.count })
        : undefined
    "
    @pointerdown="keepFocus"
  >
    <template v-if="props.count > 0">
      <button
        type="button"
        class="privacy-hit-nav__btn"
        :aria-label="t('chat.privacy.navPrev')"
        @click="emit('prev')"
      >
        ‹
      </button>
      <span
        class="privacy-hit-nav__count"
        :aria-label="t('chat.privacy.navCount', { current: Math.max(props.index, 0) + 1, count: props.count })"
      >
        {{ props.count }}
      </span>
      <button
        type="button"
        class="privacy-hit-nav__btn"
        :aria-label="t('chat.privacy.navNext')"
        @click="emit('next')"
      >
        ›
      </button>
    </template>
  </div>
</template>

<style scoped>
.privacy-hit-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 34px;
  margin: 0;
  padding: 0 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  box-sizing: border-box;
  background: var(--panel);
}

/* Пустой слот: высота ряда та же, ширины почти нет — tokenbar не едет. */
.privacy-hit-nav.is-empty {
  width: 0;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}

.privacy-hit-nav__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.privacy-hit-nav__btn:hover,
.privacy-hit-nav__btn:focus-visible {
  color: var(--accent);
  background: var(--panel-2);
}

.privacy-hit-nav__count {
  min-width: 1.5em;
  padding: 0 4px;
  color: var(--text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  text-align: center;
}
</style>
