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
import ThoughtsBlock from "@/ui/components/ThoughtsBlock.vue";
import { linkifyCommandsHtml } from "@/lib/command-links";
import type { MarkdownLabels } from "@/lib/markdown/markdown";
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
  /** Контекст пустого состояния: текущий проект и выбранный сервер. */
  emptyContext: {
    project: { name: string; color: string } | null;
    server: string | null;
  };
  /** Скрыть подпись проекта. Канал и быстрый вопрос её не показывают. */
  hideEmptyProject?: boolean;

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
  (e: "artifact", message: Message): void;
  (e: "regenerate", message: Message): void;
  (e: "open-attachment", attachment: MessageAttachment): void;
  (e: "save-attachment", attachment: MessageAttachment): void;
  (e: "share-attachment", attachment: MessageAttachment): void;
  (e: "markdown-click", event: MouseEvent): void;
  (e: "message-click", event: MouseEvent, message: Message): void;
  (e: "command-run", raw: string): void;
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
      <ThoughtsBlock
        v-if="entry.message.role === 'assistant' && entry.message.kind !== 'thought' && turnThoughtText(entry.index)"
        :text="turnThoughtText(entry.index)"
        :count="turnThoughts(entry.index).length"
        :expanded="thoughtExpanded(entry.message.id)"
        :label="t('chat.thought')"
        @tap="emit('thought-tap', $event, entry.message.id)"
        @toggle="emit('toggle-thought', entry.message.id)"
        @command-run="emit('command-run', $event)"
      />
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
        @artifact="emit('artifact', entry.message)"
        @regenerate="emit('regenerate', entry.message)"
        @open-attachment="emit('open-attachment', $event)"
        @save-attachment="emit('save-attachment', $event)"
        @share-attachment="emit('share-attachment', $event)"
        @markdown-click="emit('markdown-click', $event)"
        @message-click="emit('message-click', $event, entry.message)"
        @command-run="emit('command-run', $event)"
        @image-load="emit('image-load')"
      />
    </template>

    <ThoughtsBlock
      v-if="liveThoughtText"
      :text="liveThoughtText"
      :count="liveThoughts.length"
      :expanded="thoughtExpanded(liveKey)"
      :label="t('chat.thought')"
      @tap="emit('thought-tap', $event, liveKey)"
      @toggle="emit('toggle-thought', liveKey)"
    />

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
        v-html="linkifyCommandsHtml(mdHtml(liveStreaming, uiLabels), { live: true })"
      ></div>
    </article>

    <div
      v-if="total === 0 && !liveTyping && !liveStreaming"
      class="chat-panel__empty"
    >
      <p v-if="!hideEmptyProject" class="chat-panel__empty-project">
        <span
          v-if="emptyContext.project"
          class="chat-panel__empty-dot"
          :style="{ background: emptyContext.project.color }"
          aria-hidden="true"
        ></span>
        <span v-if="emptyContext.project">
          {{ t("project.title") }} «{{ emptyContext.project.name }}»
        </span>
        <span v-else-if="!emptyContext.server" class="chat-panel__empty-none">
          {{ t("project.none") }}
        </span>
        <span v-if="emptyContext.server" class="chat-panel__empty-server">
          <template v-if="emptyContext.project">· </template>{{ t("chat.serverSessionPick") }} «{{ emptyContext.server }}»
        </span>
      </p>
      <p class="chat-panel__empty-text">{{ t("chat.messagesEmpty") }}</p>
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

/* Контекст пустого диалога: цветная метка проекта, имя, сервер. */
.chat-panel__empty-project {
  margin: 0 0 2px;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 0.9rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.chat-panel__empty-dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

.chat-panel__empty-none,
.chat-panel__empty-server {
  color: var(--muted);
  font-weight: 500;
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

</style>
