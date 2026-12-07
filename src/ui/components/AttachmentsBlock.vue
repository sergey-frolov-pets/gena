<script setup lang="ts">
/**
 * Вложения сообщения: сетка миниатюр и строка документов.
 *
 * Компонент только рисует и переводит: открытие, скачивание и «Поделиться»
 * уходят событиями, потому что за ними стоят транспорт, кэш и лайтбокс,
 * которыми владеет `ChatView`.
 */
import { computed } from "vue";
import { useLocale } from "@/i18n";
import { formatBytes } from "@/domain/documents";
import type { MessageAttachment } from "@/storage/types";

const props = withDefaults(
  defineProps<{
    /** Картинки сообщения. */
    images?: MessageAttachment[];
    /** Документы сообщения. */
    files?: MessageAttachment[];
  }>(),
  { images: () => [], files: () => [] },
);

const emit = defineEmits<{
  /** Открыть вложение: лайтбокс для картинки, просмотр для документа. */
  open: [attachment: MessageAttachment];
  /** Скачать вложение из ленты. */
  save: [attachment: MessageAttachment, event: MouseEvent];
  /** Отдать вложение в системное меню «Поделиться». */
  share: [attachment: MessageAttachment, event: MouseEvent];
  /** Картинка догрузилась — лента держит нижнюю границу. */
  imageLoad: [];
}>();

const { t } = useLocale();

/** В пузыре показываем не больше четырёх миниатюр. */
const visibleImages = computed(() => props.images.slice(0, 4));

/** Имя вложения для подписи и `aria-label`; без имени — нейтральное «вложение». */
function attachName(attachment: MessageAttachment): string {
  const name = attachment.name?.trim();
  return name || t("chat.attachUntitled");
}
</script>

<template>
  <div v-if="images.length" class="chat-panel__images" :data-count="Math.min(images.length, 4)">
    <div v-for="(a, i) in visibleImages" :key="i" class="chat-panel__attach">
      <button
        type="button"
        class="chat-panel__image"
        :aria-label="attachName(a)"
        @click="emit('open', a)"
      >
        <img :src="a.thumb" alt="" loading="lazy" @load="emit('imageLoad')" />
        <!-- Имя картинки: видно при наведении, чтобы не занимать место всегда. -->
        <span class="chat-panel__image-name">{{ attachName(a) }}</span>
      </button>
      <div class="chat-panel__attach-actions">
        <button
          type="button"
          class="chat-panel__attach-button"
          v-tip="t('chat.attachDownload')"
          :aria-label="t('chat.attachDownload')"
          @click="emit('save', a, $event)"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 4v11" />
            <path d="m7 11 5 5 5-5" />
            <path d="M5 20h14" />
          </svg>
          <span>{{ t("chat.attachDownload") }}</span>
        </button>
        <button
          type="button"
          class="chat-panel__attach-button"
          v-tip="t('chat.attachShare')"
          :aria-label="t('chat.attachShare')"
          @click="emit('share', a, $event)"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 16V5" />
            <path d="m8 8 4-3 4 3" />
            <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
          </svg>
          <span>{{ t("chat.attachShare") }}</span>
        </button>
      </div>
    </div>
  </div>
  <div v-if="files.length" class="chat-panel__file-row">
    <div v-for="(a, i) in files" :key="`file-${i}`" class="chat-panel__attach">
      <button
        type="button"
        class="chat-panel__file-badge"
        :title="a.name"
        :aria-label="a.name"
        @click="emit('open', a)"
      >
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
        </svg>
        <span class="chat-panel__file-name">{{ a.name }}</span>
        <span v-if="a.bytes" class="chat-panel__file-size">{{ formatBytes(a.bytes) }}</span>
      </button>
      <div class="chat-panel__attach-actions">
        <button
          type="button"
          class="chat-panel__attach-button"
          v-tip="t('chat.attachDownload')"
          :aria-label="t('chat.attachDownload')"
          @click="emit('save', a, $event)"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 4v11" />
            <path d="m7 11 5 5 5-5" />
            <path d="M5 20h14" />
          </svg>
          <span>{{ t("chat.attachDownload") }}</span>
        </button>
        <button
          type="button"
          class="chat-panel__attach-button"
          v-tip="t('chat.attachShare')"
          :aria-label="t('chat.attachShare')"
          @click="emit('share', a, $event)"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 16V5" />
            <path d="m8 8 4-3 4 3" />
            <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
          </svg>
          <span>{{ t("chat.attachShare") }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-panel__images {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  max-width: 20rem;
}

.chat-panel__images[data-count="1"] {
  grid-template-columns: minmax(0, 1fr);
}

.chat-panel__image {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--panel-2);
  aspect-ratio: 4 / 3;
}

.chat-panel__image img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.chat-panel__file-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.chat-panel__file-badge {
  display: inline-flex;
  align-items: flex-start;
  gap: 5px;
  max-width: 100%;
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--muted);
  font: inherit;
  font-size: 0.75rem;
  text-align: start;
  cursor: pointer;
}

/* Значок держим у первой строки имени, а не по центру многострочного блока. */
.chat-panel__file-badge svg {
  flex: 0 0 auto;
  margin-top: 2px;
}

.chat-panel__file-badge:hover,
.chat-panel__file-badge:focus-visible {
  border-color: var(--accent);
  color: var(--text);
}

/* Имя файла показываем целиком: длинное — переносится, а не режется многоточием. */
.chat-panel__file-name {
  min-width: 0;
  color: var(--text);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.chat-panel__file-size {
  flex: 0 0 auto;
  margin-top: 1px;
  white-space: nowrap;
  opacity: 0.8;
}

/* Вложение = сам файл + строка действий под ним, как копирование у ответа. */
.chat-panel__attach {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chat-panel__attach-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.chat-panel__attach-button {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 5px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 0.66rem;
  line-height: 1.4;
  cursor: pointer;
}

.chat-panel__attach-button:hover,
.chat-panel__attach-button:focus-visible {
  background: var(--panel-2);
  color: var(--text);
}

/* Имя картинки видно по наведению, иначе оно съедало бы место в сетке. */
.chat-panel__image-name {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  padding: 2px 6px;
  overflow: hidden;
  background: color-mix(in srgb, var(--panel) 82%, transparent);
  color: var(--text);
  font-size: 0.62rem;
  line-height: 1.3;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0;
  transition: opacity 120ms ease;
  pointer-events: none;
}

.chat-panel__image:hover .chat-panel__image-name,
.chat-panel__image:focus-visible .chat-panel__image-name {
  opacity: 1;
}

/* На телефоне наведения нет: действия и имя показываем сразу. */
@media (max-width: 720px) {
  .chat-panel__attach-actions {
    opacity: 1;
  }
  .chat-panel__attach-button {
    font-size: 0.7rem;
  }
  .chat-panel__image-name {
    opacity: 1;
  }
}
</style>
