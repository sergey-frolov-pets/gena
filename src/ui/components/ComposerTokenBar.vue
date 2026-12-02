<script setup lang="ts">
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Открыт список вставки токенов. */
  pickOpen: boolean;
  /** Показаны значения (а не имена токенов). */
  viewValues: boolean;
  /** Автоподсветка ПД включена. */
  autoOn?: boolean;
}>();

const emit = defineEmits<{
  dictionary: [];
  togglePick: [];
  toggleValues: [];
  toggleAuto: [];
  exit: [];
}>();

const { t } = useLocale();
</script>

<template>
  <div class="chat-panel__tokenbar" role="toolbar" :aria-label="t('chat.tokens.bar')">
    <div class="chat-panel__tokenbar-actions">
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.matches')"
        :aria-label="t('chat.tokens.matches')"
        @click="emit('dictionary')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 9h16M9 9v11" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        data-token-trigger
        v-tip="t('chat.tokens.insert')"
        :aria-label="t('chat.tokens.insert')"
        :aria-expanded="props.pickOpen"
        @click="emit('togglePick')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 4H5v16h4" />
          <path d="M15 4h4v16h-4" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="props.viewValues ? t('chat.viewTokens') : t('chat.viewData')"
        :aria-label="props.viewValues ? t('chat.viewTokens') : t('chat.viewData')"
        :aria-pressed="!props.viewValues"
        @click="emit('toggleValues')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
          <circle cx="12" cy="12" r="2.6" />
          <path v-if="props.viewValues" d="M4 4l16 16" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="props.autoOn ? t('chat.privacy.autoOn') : t('chat.privacy.auto')"
        :aria-label="props.autoOn ? t('chat.privacy.autoOn') : t('chat.privacy.auto')"
        :class="{ 'is-auto': props.autoOn }"
        :aria-pressed="props.autoOn ? 'true' : 'false'"
        @click="emit('toggleAuto')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="8" width="16" height="11" rx="3" />
          <path d="M12 8V4M9 19v2M15 19v2" />
          <circle cx="9" cy="13" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="13" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.exit')"
        :aria-label="t('chat.tokens.exit')"
        @click="emit('exit')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 4H5v16h4" />
          <path d="M12 12h9" />
          <path d="m17 8 4 4-4 4" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.chat-panel__tokenbar {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  box-shadow: none;
  /* Над полем, но вне потока: лента идёт под кнопками, полосы фона нет.
     Прижимаем к правому краю поля ввода: слева уже стоит кнопка-глаз. */
  position: absolute;
  z-index: 6;
  bottom: calc(100% + 6px);
  inset-inline-end: 6px;
  max-width: calc(100% - 12px);
  pointer-events: none;
}

.chat-panel__tokenbar-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
  pointer-events: none;
}

.chat-panel__tokenbar-actions::-webkit-scrollbar {
  display: none;
}

.chat-panel__tokenbar .chat-panel__token-btn {
  pointer-events: auto;
}

.chat-panel__tokenbar::-webkit-scrollbar {
  display: none;
}

.chat-panel__token-btn {
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  line-height: 1.2;
  cursor: pointer;
}

/* Иконочная кнопка панели: компактный квадрат, смысл — в тултипе. */
.chat-panel__token-btn.is-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border-radius: 8px;
  color: var(--muted);
}

.chat-panel__token-btn.is-icon:hover,
.chat-panel__token-btn.is-icon:focus-visible {
  color: var(--text);
  border-color: var(--tokens-edge);
}

.chat-panel__token-btn:hover,
.chat-panel__token-btn:focus-visible {
  border-color: var(--accent);
}

.chat-panel__token-btn[aria-pressed="true"],
.chat-panel__token-btn.is-auto {
  border-color: var(--accent);
  color: var(--accent);
}

/* Автоподсветка: кнопка горит синим, пока режим включён. */
.chat-panel__token-btn.is-auto {
  background: color-mix(in srgb, var(--token-candidate) 60%, var(--panel));
}

/* Кнопки панели токенов — того же размера, что кнопки шапки чата. */
.chat-panel__tokenbar .chat-panel__token-btn {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 0.82rem;
}

.chat-panel__tokenbar .chat-panel__token-btn.is-icon {
  width: 32px;
  height: 32px;
  border-radius: 10px;
}

@media (min-width: 721px) {
  .chat-panel__token-btn.is-icon,
  .chat-panel__tokenbar .chat-panel__token-btn.is-icon {
    width: 40px;
    height: 40px;
  }

  .chat-panel__token-btn.is-icon svg,
  .chat-panel__tokenbar .chat-panel__token-btn.is-icon svg {
    width: 22px;
    height: 22px;
  }
}

@media (max-width: 720px) {
  .chat-panel__tokenbar .chat-panel__token-btn {
    min-height: 40px;
    padding: 0 12px;
    font-size: 0.88rem;
  }

  .chat-panel__tokenbar .chat-panel__token-btn.is-icon {
    width: 40px;
    height: 40px;
  }
}
</style>
