<script setup lang="ts">
/**
 * Модалка саммари диалога или проекта.
 *
 * Показывает уже готовый текст (markdown) или состояние «считаю…».
 * Генерацию и сохранение делает вызывающий — здесь только просмотр.
 */
import { computed, onBeforeUnmount, watch } from "vue";
import { useLocale } from "@/i18n";
import { renderMarkdown } from "@/lib/markdown/markdown";

const props = defineProps<{
  open: boolean;
  title: string;
  text: string;
  /** Идёт расчёт — показываем статус вместо тела. */
  busy?: boolean;
  /** Подпись статуса при busy. */
  busyLabel?: string;
}>();

const emit = defineEmits<{ close: [] }>();

const { t } = useLocale();

const html = computed(() => {
  const raw = props.text.trim();
  if (!raw) return "";
  return renderMarkdown(raw, {
    copy: t("chat.copyMessage"),
  });
});

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  emit("close");
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener("keydown", onKeydown);
    else window.removeEventListener("keydown", onKeydown);
  },
  { immediate: true },
);

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div
    v-if="open"
    class="summary-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
  >
    <div class="summary-modal__backdrop" @click="emit('close')" />
    <div class="summary-modal__card">
      <h3 class="summary-modal__title">{{ title }}</h3>
      <p v-if="busy" class="summary-modal__busy" role="status">
        {{ busyLabel || t("chat.ctx.summarizing") }}
      </p>
      <div
        v-else-if="html"
        class="summary-modal__body md-body"
        v-html="html"
      />
      <p v-else class="summary-modal__empty">{{ t("chat.ctx.summaryEmpty") }}</p>
      <div class="summary-modal__actions">
        <button type="button" class="summary-modal__btn" @click="emit('close')">
          {{ t("chat.close") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.summary-modal {
  position: fixed;
  inset: 0;
  z-index: 9700;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.summary-modal__backdrop {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 55%);
  backdrop-filter: blur(2px);
}

.summary-modal__card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(560px, 100%);
  max-height: min(80vh, 720px);
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 18px 48px rgb(0 0 0 / 32%);
}

.summary-modal__title {
  margin: 0;
  color: var(--muted);
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.summary-modal__body {
  flex: 1;
  overflow: auto;
  margin: 0;
  padding-right: 4px;
  font-size: 0.92rem;
  line-height: 1.5;
}

.summary-modal__busy,
.summary-modal__empty {
  margin: 0;
  color: var(--muted);
  font-size: 0.92rem;
}

.summary-modal__actions {
  display: flex;
  justify-content: flex-end;
}

.summary-modal__btn {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.86rem;
  cursor: pointer;
}
</style>
