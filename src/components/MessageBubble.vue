<script setup lang="ts">
/**
 * Одно сообщение ленты: пузырь, markdown-текст, история правок, картинки,
 * документы и кнопки действий.
 *
 * Компонент только рисует. Текст приходит в том виде, который должен увидеть
 * человек (значения или токены решает ChatView), а правка, копирование,
 * озвучка, выгрузка и повтор уходят событиями наружу — там живёт ход.
 */

import { computed } from "vue";
import AttachmentsBlock from "@/ui/components/AttachmentsBlock.vue";
import { useLocale } from "@/i18n";
import { markdownLabels, mdHtml } from "@/lib/markdown/chat-markdown";
import { parseCommandButtons, linkifyCommands } from "@/lib/command-buttons";
import type { Message, MessageAttachment } from "@/storage/types";

const props = withDefaults(
  defineProps<{
    /** Сообщение: роль, вид, вложения, история правок. */
    message: Message;
    /** Текст в том виде, в каком его видит человек. */
    text: string;
    /** Предыдущие версии текста, если реплику правили. */
    editTexts?: string[];
    /** Картинки сообщения. */
    images?: MessageAttachment[];
    /** Документы сообщения. */
    files?: MessageAttachment[];
    /** Подпись автора в ленте. */
    roleName: string;
    /** Время появления сообщения. */
    clock?: string;
    /** Длительность ответа. */
    elapsed?: string;
    /** Текущее вхождение токена — рамка вокруг пузыря. */
    tokenTarget?: boolean;
    /** Текст только что скопирован — галочка вместо иконки. */
    copied?: boolean;
    /** Это сообщение озвучивается прямо сейчас. */
    speaking?: boolean;
    /** Озвучка доступна в этом браузере. */
    speechAvailable?: boolean;
    /** Свою реплику можно забрать в поле ввода. */
    canLift?: boolean;
    /** У ответа можно запросить повтор. */
    canRegenerate?: boolean;
  }>(),
  { editTexts: () => [], images: () => [], files: () => [] },
);

const emit = defineEmits<{
  /** Забрать свою реплику в поле ввода. */
  lift: [];
  /** Скопировать текст сообщения. */
  copy: [];
  /** Включить или остановить озвучку. */
  speak: [];
  /** Выгрузить ответ файлом. */
  download: [kind: "md" | "txt", event: MouseEvent];
  /** Запросить повтор ответа. */
  regenerate: [];
  /** Сохранить сообщение в артефакты проекта. */
  artifact: [];
  /** Открыть вложение (лайтбокс или документ). */
  openAttachment: [attachment: MessageAttachment];
  /** Скачать вложение (картинку или документ) из ленты. */
  saveAttachment: [attachment: MessageAttachment, event: MouseEvent];
  /** Отдать вложение в системное меню «Поделиться». */
  shareAttachment: [attachment: MessageAttachment, event: MouseEvent];
  /** Клик по кнопкам внутри markdown (код, таблицы). */
  markdownClick: [event: MouseEvent];
  /** Клик по пузырю: свою реплику забираем в поле ввода. */
  messageClick: [event: MouseEvent];
  /** Клик по кнопке команды — отправить её как обычное сообщение. */
  commandRun: [raw: string];
  /** Картинка догрузилась — лента держит нижнюю границу. */
  imageLoad: [];
}>();

const { t } = useLocale();

const labels = computed(() => markdownLabels(t));
// Кнопки команд: только у ответов ассистента, команда вырезается из текста.
const parsed = computed(() =>
  props.message.role === "assistant"
    ? parseCommandButtons(props.text)
    : { buttons: [], displayText: props.text },
);
// Команды в тексте — инлайн-ссылки (gena-cmd): текст не вырезается.
const linkified = computed(() =>
  props.message.role === "assistant" ? linkifyCommands(parsed.value.displayText) : parsed.value.displayText,
);
const html = computed(() => mdHtml(linkified.value, labels.value));
const editHtml = computed(() => props.editTexts.map((value) => mdHtml(value, labels.value)));
const canExport = computed(
  () =>
    props.message.role === "assistant" &&
    (!props.message.kind || props.message.kind === "text") &&
    Boolean(props.message.content),
);
</script>

<template>
  <article
    class="chat-panel__message"
    :class="[`chat-panel__message--${message.role}`, { 'is-token-target': tokenTarget }]"
    :data-message-id="message.id"
    @click="emit('messageClick', $event)"
  >
    <span class="chat-panel__role">
      <span class="chat-panel__time">{{ clock }}</span>
      <span class="chat-panel__role-name">{{ roleName }}</span>
      <span v-if="elapsed" class="chat-panel__elapsed">{{ elapsed }}</span>
    </span>
    <div
      v-if="parsed.displayText"
      class="chat-panel__content md"
      @click="emit('markdownClick', $event)"
      v-html="html"
    ></div>
    <div v-if="parsed.buttons.length" class="chat-panel__cmd-buttons">
      <button
        v-for="btn in parsed.buttons"
        :key="btn.raw"
        type="button"
        class="chat-panel__cmd-button"
        @click.stop="emit('commandRun', btn.send)"
      >
        {{ btn.label }}
      </button>
    </div>
    <details v-if="editTexts.length" class="chat-panel__edits">
      <summary>{{ t("chat.edited") }}</summary>
      <div
        v-for="(value, i) in editHtml"
        :key="i"
        class="chat-panel__content md"
        @click="emit('markdownClick', $event)"
        v-html="value"
      ></div>
    </details>
    <AttachmentsBlock
      :images="images"
      :files="files"
      @open="emit('openAttachment', $event)"
      @save="(a, event) => emit('saveAttachment', a, event)"
      @share="(a, event) => emit('shareAttachment', a, event)"
      @image-load="emit('imageLoad')"
    />
    <div class="chat-panel__message-actions">
      <button
        v-if="canLift"
        type="button"
        class="chat-panel__action"
        v-tip="t('chat.liftMessage')"
        :aria-label="t('chat.liftMessage')"
        @click="emit('lift')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 20h4l10-10a2.8 2.8 0 1 0-4-4L4 16z" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__action"
        v-tip="copied ? t('chat.copied') : t('chat.copyMessage')"
        :aria-label="t('chat.copyMessage')"
        @click="emit('copy')"
      >
        <svg v-if="copied" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m5 13 4 4L19 7" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </svg>
      </button>
      <button
        v-if="speechAvailable && text"
        type="button"
        class="chat-panel__action"
        :class="{ 'is-on': speaking }"
        v-tip="speaking ? t('chat.stopSpeaking') : t('chat.speakReply')"
        :aria-label="speaking ? t('chat.stopSpeaking') : t('chat.speakReply')"
        :aria-pressed="speaking"
        @click="emit('speak')"
      >
        <svg v-if="speaking" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" rx="2" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M11 5 6 9H3v6h3l5 4z" />
          <path d="M16 9a4 4 0 0 1 0 6" />
        </svg>
      </button>
      <button
        v-if="canExport"
        type="button"
        class="chat-panel__action chat-panel__export"
        v-tip="t('chat.downloadMd')"
        :aria-label="t('chat.downloadMd')"
        @click="emit('download', 'md', $event)"
      >
        MD
      </button>
      <button
        v-if="canExport"
        type="button"
        class="chat-panel__action chat-panel__export"
        v-tip="t('chat.downloadTxt')"
        :aria-label="t('chat.downloadTxt')"
        @click="emit('download', 'txt', $event)"
      >
        TXT
      </button>
      <button
        v-if="text"
        type="button"
        class="chat-panel__action"
        v-tip="t('chat.saveArtifact')"
        :aria-label="t('chat.saveArtifact')"
        @click="emit('artifact')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 4h11l3 3v13H5z" />
          <path d="M9 4v5h6V4" />
          <path d="M8 14h8v6H8z" />
        </svg>
      </button>
      <button
        v-if="canRegenerate"
        type="button"
        class="chat-panel__action"
        v-tip="t('chat.regenerate')"
        :aria-label="t('chat.regenerate')"
        @click="emit('regenerate')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 12a8 8 0 1 1-2.34-5.66" />
          <path d="M20 4v5h-5" />
        </svg>
      </button>
    </div>
  </article>
</template>

<style scoped>
.chat-panel__message {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: min(100%, 36rem);
  padding: 4px 10px;
  border-radius: 14px;
}

.chat-panel__message--user {
  align-self: flex-end;
  margin-inline-start: 2rem;
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  border-end-end-radius: 4px;
}

.chat-panel__message--assistant {
  align-self: flex-start;
  margin-inline-start: 0.75rem;
  margin-inline-end: 1.25rem;
  padding-inline: 0;
  background: transparent;
}

.chat-panel__role {
  color: var(--muted);
  font-size: 0.68rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  display: inline-flex;
  align-items: baseline;
  gap: 0.35rem;
}

.chat-panel__time {
  font-size: 0.64rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.chat-panel__elapsed {
  font-size: 0.62rem;
  letter-spacing: 0;
  text-transform: none;
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
  white-space: nowrap;
}

.chat-panel__content {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.45;
  font-size: 0.88rem;
}

.chat-panel__message-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.chat-panel__message:hover .chat-panel__message-actions,
.chat-panel__message:focus-within .chat-panel__message-actions,
.chat-panel__message:last-child .chat-panel__message-actions {
  opacity: 1;
}

.chat-panel__edits {
  margin-top: 2px;
  color: var(--muted);
  font-size: 0.72rem;
}

.chat-panel__edits summary {
  cursor: pointer;
}

.chat-panel__cmd-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.chat-panel__cmd-button {
  padding: 5px 12px;
  border: 2px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--fg);
  font-size: 0.8rem;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}

.chat-panel__cmd-button:hover {
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  border-color: var(--accent);
}

/* Команда-ссылка внутри текста (gena-cmd): подчёркнутая, как обычная ссылка. */
.md-cmd {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.md-cmd:hover {
  filter: brightness(1.15);
}

.chat-panel__edits .chat-panel__content {
  margin-top: 4px;
  padding-inline-start: 8px;
  border-inline-start: 2px solid var(--border);
  opacity: 0.75;
  font-size: 0.8rem;
}

/* Действия вложений живут в дочернем компоненте: пробрасываем наведение пузыря. */
.chat-panel__message:hover :deep(.chat-panel__attach-actions),
.chat-panel__message:focus-within :deep(.chat-panel__attach-actions) {
  opacity: 1;
}

.chat-panel__message.is-token-target {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
/* Широкий монитор: обе стороны ленты стоят слева. Своя реплика остаётся
   подкрашенной (её видно по фону и подписи), но выравнивание — как у ответов:
   глазам не приходится перескакивать с края на край по широкой панели.
   На телефоне и планшете реплики остаются по разным сторонам. */
@media (min-width: 1100px) {
  .chat-panel__message {
    max-width: 100%;
  }
  .chat-panel__content {
    font-size: 0.95rem;
  }
  .chat-panel__message--user {
    align-self: flex-start;
    margin-inline-start: 0.75rem;
    margin-inline-end: 1.25rem;
    border-end-end-radius: 14px;
    border-end-start-radius: 4px;
  }
}

@media (max-width: 720px) {
  .chat-panel__message {
    max-width: min(100%, 34rem);
    padding: 6px 10px;
  }
  .chat-panel__content {
    font-size: 0.95rem;
    line-height: 1.5;
  }
  .chat-panel__role {
    font-size: 0.72rem;
  }
  .chat-panel__message-actions {
    opacity: 1;
  }
  .chat-panel__message--user {
    margin-inline-start: 1rem;
  }
}
</style>
