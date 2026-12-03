<script setup lang="ts">
/**
 * Подтверждение отправки при открытых находках ПД.
 *
 * step 1 — выбор: отменить / скрыть и отправить / отправить как есть.
 * step 2 — повторное подтверждение «как есть» (если настройка включена).
 */
import { useLocale } from "@/i18n";

const props = defineProps<{
  open: boolean;
  /** Сколько открытых находок в корпусе отправки. */
  count: number;
  /** 1 — первый диалог; 2 — подтверждение «отправить открытым». */
  step: 1 | 2;
}>();

const emit = defineEmits<{
  cancel: [];
  hideAndSend: [];
  sendPlain: [];
  confirmPlain: [];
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
    v-if="props.open"
    class="send-privacy"
    role="dialog"
    aria-modal="true"
    :aria-label="t('chat.privacy.sendConfirmTitle')"
    @pointerdown="keepFocus"
  >
    <button
      type="button"
      class="send-privacy__backdrop"
      :aria-label="t('chat.cancel')"
      @click="emit('cancel')"
    />
    <div class="send-privacy__card" :class="{ 'is-warn': props.step === 2 }">
      <strong class="send-privacy__title">{{ t("chat.privacy.sendConfirmTitle") }}</strong>
      <p class="send-privacy__body">
        {{ t("chat.privacy.sendConfirmBody", { count: props.count }) }}
      </p>
      <div class="send-privacy__actions">
        <button type="button" class="send-privacy__btn is-quiet" @click="emit('cancel')">
          {{ t("chat.cancel") }}
        </button>
        <template v-if="props.step === 1">
          <button type="button" class="send-privacy__btn is-primary" @click="emit('hideAndSend')">
            {{ t("chat.privacy.sendHide") }}
          </button>
          <button type="button" class="send-privacy__btn" @click="emit('sendPlain')">
            {{ t("chat.privacy.sendPlain") }}
          </button>
        </template>
        <button
          v-else
          type="button"
          class="send-privacy__btn is-danger"
          @click="emit('confirmPlain')"
        >
          {{ t("chat.privacy.sendPlainAgain") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.send-privacy {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 10px calc(10px + env(safe-area-inset-bottom));
}

.send-privacy__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
  cursor: pointer;
}

.send-privacy__card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(420px, 100%);
  margin-bottom: 8px;
  padding: 14px;
  border: 1px solid rgba(59, 130, 246, 0.45);
  border-radius: 12px;
  background: var(--panel);
  box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.28);
}

.send-privacy__card.is-warn {
  border-color: color-mix(in srgb, var(--danger) 55%, var(--border));
  background: color-mix(in srgb, var(--panel) 88%, var(--danger) 12%);
}

.send-privacy__title {
  margin: 0;
  font-size: 0.92rem;
  color: var(--text);
}

.send-privacy__body {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.35;
  color: var(--muted);
}

.send-privacy__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.send-privacy__btn {
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.84rem;
  line-height: 1;
  cursor: pointer;
}

.send-privacy__btn.is-quiet {
  background: transparent;
  color: var(--muted);
}

.send-privacy__btn.is-primary {
  border-color: rgba(59, 130, 246, 0.55);
  background: rgba(59, 130, 246, 0.9);
  color: #fff;
}

.send-privacy__btn.is-danger {
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 18%, var(--panel));
  color: var(--danger);
}

.send-privacy__btn:hover,
.send-privacy__btn:focus-visible {
  border-color: var(--accent);
}
</style>
