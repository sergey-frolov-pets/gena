<script setup lang="ts">
/**
 * Полоска ПД над полем ввода на телефоне.
 *
 * Два состояния: «найдено N» с кнопками «Скрыть всё» и «Разметка» — либо
 * подтверждение «Скрыто: имя» с «Отменить» на несколько секунд. Десктопное
 * облачко у слова на мобиле прыгает под пальцем, поэтому решение принимается
 * здесь, в одном месте, а слово в поле только подсвечено.
 */
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Сколько значений найдено в черновике. */
  count: number;
  /** Имя только что скрытого токена; `null` — показываем находки. */
  hidden: string | null;
  /** Скрыто несколько значений разом: подпись «Скрыто: N». */
  hiddenCount: number;
}>();

const emit = defineEmits<{
  hideAll: [];
  markup: [];
  undo: [];
  dismiss: [];
}>();

/**
 * Кнопки не забирают фокус у поля ввода: иначе клавиатура схлопывается,
 * экран прыгает, и приходится снова тыкать в поле.
 */
function keepFocus(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest('button')) event.preventDefault();
}

const { t } = useLocale();
</script>

<template>
  <div
    v-if="props.hidden !== null"
    class="privacy-peek is-hidden"
    role="status"
    @pointerdown="keepFocus"
  >
    <span class="privacy-peek__text">
      {{
        props.hiddenCount > 1
          ? t("chat.privacy.hiddenCount", { count: props.hiddenCount })
          : t("chat.privacy.hiddenToast", { name: props.hidden })
      }}
    </span>
    <button type="button" class="privacy-peek__link" @click="emit('undo')">
      {{ t("chat.privacy.undo") }}
    </button>
    <button
      type="button"
      class="privacy-peek__close"
      :aria-label="t('chat.close')"
      @click="emit('dismiss')"
    >
      ✕
    </button>
  </div>
  <div v-else-if="props.count > 0" class="privacy-peek" role="status" @pointerdown="keepFocus">
    <span class="privacy-peek__text">{{ t("chat.privacy.found", { count: props.count }) }}</span>
    <div class="privacy-peek__actions">
      <button type="button" class="privacy-peek__btn" @click="emit('hideAll')">
        {{ t("chat.privacy.hideAll") }}
      </button>
      <button type="button" class="privacy-peek__btn is-quiet" @click="emit('markup')">
        {{ t("chat.privacy.markup") }}
      </button>
    </div>
    <button
      type="button"
      class="privacy-peek__close"
      :aria-label="t('chat.close')"
      @click="emit('dismiss')"
    >
      ✕
    </button>
  </div>
</template>

<style scoped>
.privacy-peek {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  margin: 0 0 6px;
  padding: 4px 8px 4px 10px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  border-radius: 10px;
  background: rgba(59, 130, 246, 0.08);
}

.privacy-peek.is-hidden {
  border-color: rgba(34, 197, 94, 0.4);
  background: rgba(34, 197, 94, 0.1);
}

.privacy-peek__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--text);
}

.privacy-peek__close {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.privacy-peek__close:hover {
  background: rgba(127, 127, 127, 0.16);
}

.privacy-peek__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
}

.privacy-peek__btn {
  padding: 6px 10px;
  border: 1px solid rgba(59, 130, 246, 0.45);
  border-radius: 8px;
  background: rgba(59, 130, 246, 0.14);
  color: var(--text);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.privacy-peek__btn.is-quiet {
  border-color: var(--border);
  background: transparent;
  color: var(--muted);
}

.privacy-peek__link {
  flex: 0 0 auto;
  padding: 6px 8px;
  border: 0;
  background: transparent;
  color: var(--accent, #2563eb);
  font-size: 12px;
  cursor: pointer;
}

@media (min-width: 721px) {
  .privacy-peek {
    display: none;
  }
}
</style>
