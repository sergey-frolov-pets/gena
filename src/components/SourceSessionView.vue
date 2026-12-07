<script setup lang="ts">
/**
 * Диалог-источник артефакта, которого нет в этом браузере.
 *
 * Артефакт серверного проекта помнит серверный id сессии, но локальной копии
 * может не быть: её не импортировали или она удалена. Вместо «не найден»
 * показываем историю с сервера — только чтение, без отправки сообщений.
 * Кнопка «к источнику» ведёт к нужному сообщению так же, как в локальном случае:
 * скролл к нему и короткая подсветка.
 */
import { nextTick, onBeforeUnmount, ref, watch } from "vue";

import { isPhantomTap } from "@/shared/press-guard";
import type { SourceMessage } from "@/domain/artifact";

const props = defineProps<{
  open: boolean;
  title: string;
  hint: string;
  messages: SourceMessage[];
  /** Сообщение, к которому ведёт «к источнику». */
  targetId?: string;
  loading: boolean;
  error: string;
  loadingLabel: string;
  emptyLabel: string;
  closeLabel: string;
}>();

const emit = defineEmits<{ close: [] }>();

const cardEl = ref<HTMLElement | null>(null);
const openedAt = ref(0);

function closeNow(): void {
  if (isPhantomTap(openedAt.value, Date.now())) return;
  emit("close");
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  emit("close");
}

function formatTime(value: number): string {
  if (!value) return "";
  const date = new Date(value);
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Скролл к сообщению-источнику: окно открывается на нём, а не на начале. */
async function scrollToTarget(): Promise<void> {
  await nextTick();
  const host = cardEl.value;
  if (!host || !props.targetId) return;
  const selector = "[data-source-id=" + JSON.stringify(props.targetId) + "]";
  const element = host.querySelector(selector) as HTMLElement | null;
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      openedAt.value = Date.now();
      window.addEventListener("keydown", onKeydown);
      void scrollToTarget();
    } else {
      window.removeEventListener("keydown", onKeydown);
    }
  },
  { immediate: true },
);

watch(
  () => [props.messages.length, props.targetId],
  () => {
    if (props.open) void scrollToTarget();
  },
);

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div
    v-if="open"
    class="src-view"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    @click.self="closeNow"
  >
    <div ref="cardEl" class="src-view__card">
      <header class="src-view__head">
        <div class="src-view__titles">
          <h3 class="src-view__title">{{ title }}</h3>
          <p class="src-view__hint">{{ hint }}</p>
        </div>
        <button type="button" class="src-view__close" :title="closeLabel" @click="closeNow">
          ✕
        </button>
      </header>

      <p v-if="loading" class="src-view__state">{{ loadingLabel }}</p>
      <p v-else-if="error" class="src-view__state is-error">{{ error }}</p>
      <p v-else-if="messages.length === 0" class="src-view__state">{{ emptyLabel }}</p>

      <ol v-else class="src-view__list">
        <li
          v-for="message in messages"
          :key="message.id"
          class="src-msg"
          :class="['is-' + message.role, message.id === targetId ? 'is-target' : '', message.thought ? 'is-thought' : '']"
          :data-source-id="message.id"
        >
          <div class="src-msg__meta">
            <span class="src-msg__role">{{ message.role }}</span>
            <span class="src-msg__time">{{ formatTime(message.createdAt) }}</span>
          </div>
          <div class="src-msg__text">{{ message.content }}</div>
        </li>
      </ol>

      <div class="src-view__actions">
        <button type="button" class="src-view__btn" @click="closeNow">{{ closeLabel }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.src-view {
  position: fixed;
  inset: 0;
  z-index: 9500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgb(0 0 0 / 55%);
  backdrop-filter: blur(2px);
}

.src-view__card {
  display: flex;
  flex-direction: column;
  width: min(720px, 100%);
  max-height: 84vh;
  overflow-y: auto;
  padding: 16px 18px 14px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 18px 48px rgb(0 0 0 / 32%);
}

.src-view__head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 12px;
}

.src-view__titles {
  flex: 1;
  min-width: 0;
}

.src-view__title {
  margin: 0;
  font-size: 1rem;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.src-view__hint {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 0.78rem;
}

.src-view__close {
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.8rem;
  cursor: pointer;
}

.src-view__state {
  margin: 12px 0;
  color: var(--muted);
  font-size: 0.9rem;
}

.src-view__state.is-error {
  color: var(--danger, #c2410c);
}

.src-view__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.src-msg {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
}

.src-msg.is-user {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
}

.src-msg.is-thought {
  color: var(--muted);
  font-style: italic;
}

.src-msg.is-target {
  box-shadow: 0 0 0 2px var(--accent);
}

.src-msg__meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
  color: var(--muted);
  font-size: 0.72rem;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.src-msg__text {
  font-size: 0.9rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.src-view__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.src-view__btn {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.86rem;
  cursor: pointer;
}
</style>
