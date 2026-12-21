<script setup lang="ts">
import { ref } from "vue";
import { useLocale } from "@/i18n";
import type { Agent } from "@/storage/types";

const props = defineProps<{
  /** Защищённый режим: рамка и фон поля ввода другие. */
  tokenMode?: boolean;
  /** Раскладка кнопок: колонки по краям или ряд в одну строку. */
  layout?: string;
  /** Идёт диктовка: рамка красная, микрофон пульсирует. */
  recording?: boolean;
  /** Поле высокое — показываем «Очистить». */
  tall?: boolean;
  /** Поле можно свернуть — показываем «Свернуть». */
  collapsible?: boolean;
  disabled?: boolean;
  contextOpen?: boolean;
  contextCount?: number;
  agentOpen?: boolean;
  agents?: Agent[];
  activeAgentId?: string | null;
  /** Оболочка выбирает контакт: кнопки агента в композере нет. */
  hideAgentPick?: boolean;
  dictationAvailable?: boolean;
  dictationListening?: boolean;
  quickCount?: number;
  quickOpen?: boolean;
  busy?: boolean;
  canSend?: boolean;
}>();

const emit = defineEmits<{
  clear: [];
  attach: [];
  context: [];
  agentToggle: [];
  agentChoose: [id: string];
  collapse: [];
  dictate: [];
  quick: [];
  stop: [];
  send: [];
  gripDown: [PointerEvent];
  gripReset: [];
}>();

const { t } = useLocale();
const boxEl = ref<HTMLElement | null>(null);

defineExpose({ boxEl });
</script>

<template>
  <div
    ref="boxEl"
    class="chat-panel__composer-box"
    :class="[
      `is-buttons-${props.layout ?? 'column'}`,
      { 'is-recording': props.recording, 'is-token-mode': props.tokenMode },
    ]"
  >
    <div class="chat-panel__composer-side">
      <div class="chat-panel__composer-lead">
        <div class="chat-panel__composer-edge chat-panel__composer-edge--top">
          <button
            v-if="props.tall"
            type="button"
            class="chat-panel__icon-btn chat-panel__clear"
            v-tip="t('chat.clearInput')"
            :aria-label="t('chat.clearInput')"
            @click="emit('clear')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div class="chat-panel__composer-edge">
          <button
            type="button"
            class="chat-panel__icon-btn"
            v-tip="t('chat.attachFile')"
            :aria-label="t('chat.attachFile')"
            :disabled="props.disabled"
            @click="emit('attach')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20.5 11.5 12 20a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__icon-btn chat-panel__context-btn"
            :class="{ 'is-on': props.contextOpen || (props.contextCount ?? 0) > 0 }"
            v-tip="t('chat.ctx.add')"
            :aria-label="t('chat.ctx.add')"
            :aria-expanded="props.contextOpen"
            :disabled="props.disabled"
            @click="emit('context')"
            @keydown="props.disabled ? undefined : emit('context')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9" />
            </svg>
          </button>
          <div v-if="!props.hideAgentPick" class="chat-panel__agent-pick" data-agent-trigger>
            <button
              type="button"
              class="chat-panel__icon-btn"
              :class="{ 'is-on': props.agentOpen }"
              v-tip="t('chat.agent')"
              :aria-label="t('chat.agent')"
              :aria-expanded="props.agentOpen"
              :disabled="props.disabled || (props.agents?.length ?? 0) === 0"
              @click="emit('agentToggle')"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="3" />
                <path d="M5 19a7 7 0 0 1 14 0" />
              </svg>
            </button>
            <div
              v-if="props.agentOpen"
              class="chat-panel__agent-menu"
              role="listbox"
              :aria-label="t('chat.agent')"
            >
              <button
                v-for="agent in props.agents ?? []"
                :key="agent.id"
                type="button"
                class="chat-panel__agent-option"
                :class="{ 'is-on': agent.id === props.activeAgentId }"
                role="option"
                :aria-selected="agent.id === props.activeAgentId"
                @click="emit('agentChoose', agent.id)"
              >
                {{ agent.name }}
              </button>
            </div>
          </div>
        </div>
      </div>
      <slot />
      <!-- Облачко над словом в поле: абсолютное позиционирование от рамки поля. -->
      <slot name="popover" />
    </div>
    <div class="chat-panel__composer-actions">
      <div class="chat-panel__composer-edge chat-panel__composer-edge--top">
        <button
          v-if="props.collapsible"
          type="button"
          class="chat-panel__icon-btn chat-panel__collapse"
          v-tip="t('chat.collapseInput')"
          :aria-label="t('chat.collapseInput')"
          @click="emit('collapse')"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>
      <div class="chat-panel__composer-edge">
        <div class="chat-panel__composer-stack chat-panel__composer-stack--voice">
          <button
            v-if="props.dictationAvailable"
            type="button"
            class="chat-panel__icon-btn chat-panel__mic"
            :class="{ 'is-listening': props.dictationListening }"
            v-tip="props.dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
            :aria-label="props.dictationListening ? t('chat.dictateStop') : t('chat.dictate')"
            :aria-pressed="props.dictationListening"
            :disabled="props.disabled"
            @click="emit('dictate')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3" />
            </svg>
          </button>
          <button
            v-if="(props.quickCount ?? 0) > 0"
            type="button"
            class="chat-panel__icon-btn"
            data-quick-trigger
            v-tip="t('chat.quickReplies')"
            :aria-label="t('chat.quickReplies')"
            :aria-expanded="props.quickOpen"
            :disabled="props.disabled"
            @click="emit('quick')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M13 2 5 13.5h6L10 22l9-12h-6z" />
            </svg>
          </button>
        </div>
        <div class="chat-panel__composer-stack chat-panel__composer-stack--send">
          <button
            v-if="props.busy"
            type="button"
            class="chat-panel__send is-stop"
            v-tip="t('chat.stop')"
            :aria-label="t('chat.stop')"
            @click="emit('stop')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <rect x="5" y="5" width="14" height="14" rx="2.5" />
            </svg>
          </button>
          <button
            type="button"
            class="chat-panel__send is-primary"
            v-tip="t('chat.send')"
            :aria-label="t('chat.send')"
            :disabled="!props.canSend"
            @click="emit('send')"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 12h15" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
    <span
      class="chat-panel__grip"
      role="separator"
      aria-orientation="horizontal"
      v-tip="t('chat.resizeInput')"
      :aria-label="t('chat.resizeInput')"
      @pointerdown="emit('gripDown', $event)"
      @dblclick="emit('gripReset')"
    />
  </div>
</template>

<style scoped>
.chat-panel__composer-box {
  position: relative;
  display: flex;
  /* Колонки кнопок тянутся на высоту поля: кнопки прижимаются к низу,
     текст занимает всю ширину между ними. */
  align-items: stretch;
  gap: 6px;
  padding: 5px 6px 5px 10px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel-2);
}

/* Ручка ручного растяжения поля на его верхней границе: тянем вверх — выше,
   вниз — ниже, двойной клик — сброс. */
.chat-panel__grip {
  position: absolute;
  left: 50%;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 8px;
  transform: translate(-50%, -50%);
  color: var(--muted);
  opacity: 0.55;
  cursor: ns-resize;
  touch-action: none;
}

.chat-panel__grip::after {
  content: "";
  width: 20px;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
  box-shadow: 0 -3px 0 currentColor;
}

.chat-panel__grip:hover {
  opacity: 1;
  color: var(--text);
}

/* Защищённый режим: поле ввода заметно отличается от обычного диалога. */
.chat-panel__composer-box.is-token-mode {
  border-color: var(--tokens-edge);
  background: var(--tokens-bg);
}

.chat-panel__composer-box.is-token-mode:focus-within {
  border-color: var(--accent);
}

.chat-panel__composer-side {
  display: flex;
  flex: 1 1 auto;
  /* Кнопки тянутся на высоту поля, поле — по тексту (align-self: flex-start). */
  align-items: stretch;
  gap: 4px;
  min-width: 0;
}

/* Левая колонка: очистить сверху, скрепка и агент снизу. */
.chat-panel__composer-lead {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

/* Правая колонка: свернуть сверху, микрофон и отправка снизу. */
.chat-panel__composer-actions {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

/* Четыре строки: «Очистить» и «Свернуть» — верх своей колонки,
   остальные кнопки остаются внизу. */
.chat-panel__composer-box.is-buttons-column .chat-panel__composer-edge--top {
  margin-block-end: auto;
}

/* В столбце кнопки мельче (26px): очистить + скрепка + агент = 82px,
   это ровно высота трёх строк поля — колонка не выпирает за рамку. */
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-lead
  .chat-panel__icon-btn,
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-actions
  .chat-panel__icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 9px;
}

.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-lead
  .chat-panel__icon-btn
  svg,
.chat-panel__composer-box.is-buttons-column
  .chat-panel__composer-actions
  .chat-panel__icon-btn
  svg {
  width: 16px;
  height: 16px;
}

/* Одна и две строки: весь набор кнопок каждой стороны — в один ряд, по центру
   по вертикали (в однострочном поле кнопки сидят на середине, а не по нижней
   кромке). */
.chat-panel__composer-box.is-buttons-row {
  align-items: center;
}

.chat-panel__composer-box.is-buttons-row .chat-panel__composer-lead,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-actions,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-edge,
.chat-panel__composer-box.is-buttons-row .chat-panel__composer-stack {
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
}

/* Группы внутри колонки тоже вертикальные, без своего ряда. */
.chat-panel__composer-stack {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.chat-panel__composer-stack .chat-panel__icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 9px;
}

.chat-panel__composer-stack .chat-panel__icon-btn svg {
  width: 16px;
  height: 16px;
}

/* Группа кнопок в колонке — тоже столбец, не ряд. */
.chat-panel__composer-edge {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

/* Узкие кнопки: набор не съедает ширину текста. */
.chat-panel__composer-box .chat-panel__icon-btn,
.chat-panel__composer-box .chat-panel__send,
.chat-panel__composer-box .chat-panel__send.is-stop {
  width: 28px;
  height: 28px;
}

.chat-panel__composer-box .chat-panel__icon-btn svg,
.chat-panel__composer-box .chat-panel__send svg {
  width: 16px;
  height: 16px;
}

/* «Очистить» — верх левой колонки. */
.chat-panel__clear {
  color: var(--muted);
  opacity: 0.75;
}

.chat-panel__clear:hover:not(:disabled) {
  color: var(--danger);
  opacity: 1;
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}

.chat-panel__composer-box:focus-within {
  border-color: var(--accent);
}

.chat-panel__composer-box.is-recording {
  border-color: var(--danger);
}

.chat-panel__icon-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.chat-panel__icon-btn:hover:not(:disabled) {
  color: var(--text);
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

.chat-panel__icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.chat-panel__icon-btn.is-on {
  color: var(--accent);
}

.chat-panel__mic.is-listening,
.chat-panel__mic.is-listening:hover:not(:disabled) {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  animation: gena-mic-pulse 1.4s ease-in-out infinite;
}

@keyframes gena-mic-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--danger) 45%, transparent);
  }
  50% {
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--danger) 0%, transparent);
  }
}

.chat-panel__send {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
  color: var(--text);
  cursor: pointer;
}

.chat-panel__send.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}

.chat-panel__send:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* Стоп рядом с отправкой: маленький, чтобы не спорить с основной кнопкой. */
.chat-panel__send.is-stop {
  width: 30px;
  height: 30px;
  align-self: center;
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
  border-radius: 9px;
  color: var(--danger);
}

.chat-panel__agent-pick {
  position: relative;
  display: flex;
  flex: 0 0 auto;
}

.chat-panel__agent-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 180px;
  max-width: min(280px, 70vw);
  max-height: min(40vh, 280px);
  overflow-y: auto;
  padding: 6px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.2);
}

.chat-panel__agent-option {
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 0.88rem;
  text-align: start;
  cursor: pointer;
}

.chat-panel__agent-option:hover,
.chat-panel__agent-option.is-on {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

@media (max-width: 720px) {
  /* Кнопки держим узкими на телефоне: в ряду (одна строка) они не должны
     съедать ширину у текста. Раскладка по строкам от этого не меняется. */
  .chat-panel__composer-box .chat-panel__icon-btn,
  .chat-panel__composer-box .chat-panel__send,
  .chat-panel__composer-box .chat-panel__send.is-stop {
    width: 28px;
    height: 28px;
  }
}

@media (min-width: 721px) {
  .chat-panel__composer-box .chat-panel__icon-btn,
  .chat-panel__composer-box .chat-panel__send,
  .chat-panel__composer-box .chat-panel__send.is-stop {
    width: 28px;
    height: 28px;
  }

  .chat-panel__composer-box .chat-panel__icon-btn svg,
  .chat-panel__composer-box .chat-panel__send svg {
    width: 16px;
    height: 16px;
  }
}
</style>
