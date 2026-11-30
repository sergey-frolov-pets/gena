<script setup lang="ts">
/**
 * Лента диалога: окно сообщений, блоки мыслей, живой ответ, пустое состояние.
 *
 * Компонент ничего не знает о сессиях, токенах и транспортах: всё, что нужно
 * для показа, приходит пропсами-функциями и готовыми строками, а действия
 * уходят наружу событиями. Так `ChatView` остаётся владельцем состояния,
 * а разметка ленты живёт одним куском.
 */
import MessageBubble from "@/components/MessageBubble.vue";
import type { MarkdownLabels } from "@/lib/markdown";
import type { TranslateFn } from "@/i18n/types";
import type { Message, MessageAttachment } from "@/storage/types";

/** Сообщение вместе со сквозным индексом по всей ленте. */
export interface FeedEntry {
  message: Message;
  index: number;
}

defineProps<{
  /** Окно рендера: последние `hiddenCount + renderedFeed.length` сообщений. */
  renderedFeed: FeedEntry[];
  /** Сколько сообщений скрыто над окном. */
  hiddenCount: number;
  /** Индекс последнего сообщения ленты: на нём живёт «перегенерировать». */
  lastIndex: number;
  /** Всего сообщений в диалоге — для пустого состояния. */
  total: number;
  /** Ключ живого блока мыслей (`live`). */
  liveKey: string;

  t: TranslateFn;

  roleLabel: (message: Message) => string;
  agentRoleLabel: () => string;
  messageClock: (message: Message) => string;
  messageElapsed: (index: number) => string;
  turnThoughts: (index: number) => Message[];
  turnThoughtText: (index: number) => string;
  thoughtExpanded: (key: string) => boolean;
  markedContent: (text: string, messageId: string) => string;
  displayContent: (text: string, messageId?: string) => string;
  spokenContent: (text: string, messageId?: string) => string;
  imagesOf: (message: Message) => MessageAttachment[];
  filesOf: (message: Message) => MessageAttachment[];
  /** Разметка живого ответа и подписи кнопок в ней. */
  mdHtml: (text: string, labels: MarkdownLabels) => string;
  uiLabels: MarkdownLabels;

  liveStreaming: string;
  liveThoughtText: string;
  liveThoughts: Message[];
  liveClock: string;
  liveElapsed: string;
  liveTyping: boolean;
  typingLabel: string;
  composerDisabled: boolean;

  occurrenceMessageId: string | null;
  copiedId: string | null;
  speakingId: string | null;
  speechAvailable: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  (e: "earlier"): void;
  (e: "starter", n: number): void;
  (e: "thought-tap", event: MouseEvent, key: string): void;
  (e: "toggle-thought", key: string): void;
  (e: "lift", message: Message): void;
  (e: "copy", id: string, text: string): void;
  (e: "speak", id: string, text: string): void;
  (e: "download", message: Message, kind: "md" | "txt", event: MouseEvent): void;
  (e: "regenerate", message: Message): void;
  (e: "open-attachment", attachment: MessageAttachment): void;
  (e: "save-attachment", attachment: MessageAttachment): void;
  (e: "share-attachment", attachment: MessageAttachment): void;
  (e: "markdown-click", event: MouseEvent): void;
  (e: "message-click", event: MouseEvent, message: Message): void;
  (e: "image-load"): void;
}>();
</script>

<template>
  <div class="chat-panel__thread">
    <div v-if="hiddenCount > 0" class="chat-panel__earlier">
      <button type="button" class="chat-panel__earlier-btn" @click="emit('earlier')">
        {{ t("chat.showEarlier", { count: hiddenCount }) }}
      </button>
    </div>
    <template v-for="entry in renderedFeed" :key="entry.message.id">
      <div
        v-if="entry.message.role === 'assistant' && entry.message.kind !== 'thought' && turnThoughtText(entry.index)"
        class="chat-panel__thought"
        :class="{ 'is-open': thoughtExpanded(entry.message.id) }"
        @click="emit('thought-tap', $event, entry.message.id)"
      >
        <button
          type="button"
          class="chat-panel__thought-toggle"
          :aria-expanded="thoughtExpanded(entry.message.id)"
          @click="emit('toggle-thought', entry.message.id)"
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
          <span>{{ t("chat.thought") }}</span>
          <span class="chat-panel__thought-count">{{ turnThoughts(entry.index).length }}</span>
        </button>
        <div class="chat-panel__thought-body">
          <div class="chat-panel__thought-inner">{{ turnThoughtText(entry.index) }}</div>
        </div>
      </div>
      <MessageBubble
        v-if="entry.message.kind !== 'thought'"
        :message="entry.message"
        :data-message-id="entry.message.id"
        :text="markedContent(entry.message.content, entry.message.id)"
        :edit-texts="(entry.message.edits ?? []).map((text) => displayContent(text))"
        :images="imagesOf(entry.message)"
        :files="filesOf(entry.message)"
        :role-name="roleLabel(entry.message)"
        :clock="messageClock(entry.message)"
        :elapsed="messageElapsed(entry.index)"
        :token-target="occurrenceMessageId === entry.message.id"
        :copied="copiedId === entry.message.id"
        :speaking="speakingId === entry.message.id"
        :speech-available="speechAvailable"
        :can-lift="entry.message.role === 'user' && !entry.message.kind"
        :can-regenerate="
          entry.message.role === 'assistant' && entry.index === lastIndex && !busy
        "
        @lift="emit('lift', entry.message)"
        @copy="emit('copy', entry.message.id, displayContent(entry.message.content, entry.message.id))"
        @speak="emit('speak', entry.message.id, spokenContent(entry.message.content, entry.message.id))"
        @download="(kind, event) => emit('download', entry.message, kind, event)"
        @regenerate="emit('regenerate', entry.message)"
        @open-attachment="emit('open-attachment', $event)"
        @save-attachment="emit('save-attachment', $event)"
        @share-attachment="emit('share-attachment', $event)"
        @markdown-click="emit('markdown-click', $event)"
        @message-click="emit('message-click', $event, entry.message)"
        @image-load="emit('image-load')"
      />
    </template>

    <div
      v-if="liveThoughtText"
      class="chat-panel__thought"
      :class="{ 'is-open': thoughtExpanded(liveKey) }"
      @click="emit('thought-tap', $event, liveKey)"
    >
      <button
        type="button"
        class="chat-panel__thought-toggle"
        :aria-expanded="thoughtExpanded(liveKey)"
        @click="emit('toggle-thought', liveKey)"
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
        <span>{{ t("chat.thought") }}</span>
        <span class="chat-panel__thought-count">{{ liveThoughts.length }}</span>
      </button>
      <div class="chat-panel__thought-body">
        <div class="chat-panel__thought-inner">{{ liveThoughtText }}</div>
      </div>
    </div>

    <article
      v-if="liveStreaming"
      class="chat-panel__message chat-panel__message--assistant"
    >
      <span class="chat-panel__role">
        <span v-if="liveClock" class="chat-panel__time">{{ liveClock }}</span>
        <span class="chat-panel__role-name">{{ agentRoleLabel() }}</span>
        <span v-if="liveElapsed" class="chat-panel__elapsed">{{ liveElapsed }}</span>
      </span>
      <div
        class="chat-panel__content md"
        @click="emit('markdown-click', $event)"
        v-html="mdHtml(liveStreaming, uiLabels)"
      ></div>
    </article>

    <div
      v-if="total === 0 && !liveTyping && !liveStreaming"
      class="chat-panel__empty"
    >
      <p class="chat-panel__empty-text">{{ t("chat.messagesEmpty") }}</p>
      <p class="chat-panel__empty-title">{{ t("chat.starters.title") }}</p>
      <div class="chat-panel__starters">
        <button
          v-for="n in 3"
          :key="n"
          type="button"
          class="chat-panel__starter"
          :disabled="composerDisabled"
          @click="emit('starter', n)"
        >
          {{ t(`chat.starters.${n}` as never) }}
        </button>
      </div>
    </div>
    <p v-if="liveTyping" class="chat-panel__thinking">
      {{ typingLabel }}<span v-if="liveElapsed" class="chat-panel__elapsed"> · {{ liveElapsed }}</span>
    </p>
  </div>
</template>

<style scoped>
/* Обёртка нужна ResizeObserver: рост контента возвращает читателя к низу. */
.chat-panel__thread {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
}
/* Кнопка «показать раньше»: над окном рендера, по центру, ненавязчивая. */
.chat-panel__earlier {
  display: flex;
  justify-content: center;
  padding: 2px 0 4px;
}

.chat-panel__earlier-btn {
  border: 1px dashed var(--border);
  background: transparent;
  color: var(--muted);
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 0.78rem;
  cursor: pointer;
}

.chat-panel__earlier-btn:hover {
  color: var(--text);
  border-color: var(--accent);
}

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

.chat-panel__thinking {
  margin: 0;
  color: var(--muted);
  font-size: 0.8rem;
  font-style: italic;
}

/* --- Пустое состояние: стартеры ------------------------------------------ */
.chat-panel__empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 16px;
  text-align: center;
}

.chat-panel__empty-text,
.chat-panel__empty-title {
  margin: 0;
  color: var(--muted);
  font-size: 0.84rem;
}

.chat-panel__empty-title {
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.chat-panel__starters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.chat-panel__starter {
  padding: 6px 10px;
  border-radius: 999px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.8rem;
}

.chat-panel__starter:hover:not(:disabled) {
  border-color: var(--accent);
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
