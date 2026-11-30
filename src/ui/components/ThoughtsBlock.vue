<script setup lang="ts">
/**
 * Блок размышлений модели: строка с шевроном и счётчиком, раскрывающийся текст.
 *
 * Один и тот же блок рисует и завершённый ход (сгруппированные мысли), и живой
 * ответ. Компонент не решает, когда показываться — это делает родитель через
 * `v-if`, — и не знает ключей: событие `toggle` уходит без аргументов, ключ
 * подставляет лента.
 */
defineProps<{
  /** Текст размышлений, уже собранный родителем. */
  text: string;
  /** Сколько мыслей в блоке — цифра справа от подписи. */
  count: number;
  /** Блок раскрыт. */
  expanded: boolean;
  /** Подпись заголовка («Размышления»). */
  label: string;
}>();

const emit = defineEmits<{
  /** Клик по блоку: выделение текста не должно схлопывать размышления. */
  tap: [event: MouseEvent];
  /** Переключить раскрытие. */
  toggle: [];
}>();
</script>

<template>
  <div class="chat-panel__thought" :class="{ 'is-open': expanded }" @click="emit('tap', $event)">
    <button
      type="button"
      class="chat-panel__thought-toggle"
      :aria-expanded="expanded"
      @click="emit('toggle')"
    >
      <svg
        class="chat-panel__thought-chevron"
        viewBox="0 0 24 24"
        width="13"
        height="13"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M9 6l6 6-6 6" />
      </svg>
      <span>{{ label }}</span>
      <span class="chat-panel__thought-count">{{ count }}</span>
    </button>
    <div class="chat-panel__thought-body">
      <div class="chat-panel__thought-inner">{{ text }}</div>
    </div>
  </div>
</template>

<style scoped>
/* --- Размышления: строка с шевроном, текст приглушённый (как в Cursor) --- */
.chat-panel__thought {
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.chat-panel__thought-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: stretch;
  width: 100%;
  min-height: 26px;
  padding: 3px 6px 3px 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 0.76rem;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
}

.chat-panel__thought.is-open {
  cursor: pointer;
}

.chat-panel__thought-toggle:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--panel-2) 65%, transparent);
}

.chat-panel__thought-chevron {
  flex: 0 0 auto;
  transition: transform 0.15s ease;
}

.chat-panel__thought.is-open .chat-panel__thought-chevron {
  transform: rotate(90deg);
}

.chat-panel__thought-body {
  display: grid;
  grid-template-rows: 0fr;
  align-self: stretch;
  transition: grid-template-rows 0.18s ease;
}

.chat-panel__thought.is-open .chat-panel__thought-body {
  grid-template-rows: 1fr;
}

.chat-panel__thought-inner {
  overflow: hidden;
  min-height: 0;
  margin-left: 7px;
  padding-left: 10px;
  border-left: 2px solid color-mix(in srgb, var(--border) 80%, transparent);
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__thought.is-open .chat-panel__thought-inner {
  padding-top: 4px;
  padding-bottom: 2px;
}

/* --- Единый блок размышлений: счётчик мыслей ---------------------------- */
.chat-panel__thought-count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--muted);
  font-size: 0.7rem;
  line-height: 18px;
  text-align: center;
}
</style>
