<script setup lang="ts">
import { useLocale } from "@/i18n";
import type { FeedEntry, FeedSelection } from "@/ui/composables/useFeedSelection";

/**
 * Панель под полем: что делать с фрагментом, выделенным в ленте сообщений.
 * Три состояния — заменить на известный токен, переименовать/снять существующий,
 * создать новый. Действия остаются у родителя: компонент только показывает.
 */
const props = defineProps<{
  /** Выделенный фрагмент ленты. */
  selection: FeedSelection | null;
  /** Запись справочника, совпавшая с выделением. */
  match: FeedEntry | null;
  /** Выделен ровно канонический токен — заменять нечего. */
  alreadyToken: boolean;
  /** Имя нового или переименовываемого токена. */
  name: string;
  /** Новый токен общий для всех диалогов. */
  shared: boolean;
  /** Подсказки имён: справочник и имена этого диалога. */
  groups: { dictionary: string[]; dialog: string[] };
  /** Есть ли что предлагать. */
  hasSuggestions: boolean;
}>();

const emit = defineEmits<{
  "update:name": [value: string];
  "update:shared": [value: boolean];
  replace: [];
  applyDialogName: [];
  untokenize: [];
  create: [];
  clear: [];
}>();

const { t } = useLocale();

function onNameInput(event: Event): void {
  emit("update:name", (event.target as HTMLInputElement).value);
}

function onSharedChange(event: Event): void {
  emit("update:shared", (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <div
    class="chat-panel__selection is-feed"
    role="group"
    :aria-label="t('chat.tokens.selection')"
  >
    <span class="chat-panel__selection-text" :title="props.selection?.text ?? ''">
      «{{ props.selection?.text }}»
    </span>
    <template v-if="props.match && !props.alreadyToken">
      <span class="chat-panel__selection-target">⟦{{ props.match.name }}⟧</span>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.replaceSelection')"
        :aria-label="t('chat.tokens.replaceSelection')"
        @click="emit('replace')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m5 13 4 4L19 7" />
        </svg>
      </button>
    </template>
    <template v-else-if="props.alreadyToken">
      <input
        :value="props.name"
        class="chat-panel__selection-input"
        type="text"
        :placeholder="t('chat.tokens.dialogName')"
        :aria-label="t('chat.tokens.dialogName')"
        @input="onNameInput"
        @keydown.enter.prevent="emit('applyDialogName')"
      />
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.dialogName')"
        :aria-label="t('chat.tokens.dialogName')"
        :disabled="!props.name.trim()"
        @click="emit('applyDialogName')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m5 13 4 4L19 7" />
        </svg>
      </button>
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.untokenize')"
        :aria-label="t('chat.tokens.untokenize')"
        @click="emit('untokenize')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </template>
    <template v-else>
      <input
        :value="props.name"
        class="chat-panel__selection-input"
        type="text"
        :placeholder="t('tokens.name')"
        :aria-label="t('tokens.name')"
        @input="onNameInput"
        @keydown.enter.prevent="emit('create')"
      />
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="t('chat.tokens.makeToken')"
        :aria-label="t('chat.tokens.makeToken')"
        :disabled="!props.name.trim()"
        @click="emit('create')"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <span
        v-if="props.hasSuggestions"
        class="chat-panel__selection-suggest"
      >
        <button
          v-for="suggestion in props.groups.dictionary"
          :key="`dict-${suggestion}`"
          type="button"
          class="chat-panel__selection-sug"
          @click="emit('update:name', suggestion)"
        >
          ⟦{{ suggestion }}⟧
        </button>
        <button
          v-for="suggestion in props.groups.dialog"
          :key="`dialog-${suggestion}`"
          type="button"
          class="chat-panel__selection-sug is-dialog"
          @click="emit('update:name', suggestion)"
        >
          ⟦{{ suggestion }}⟧
        </button>
      </span>
      <label class="chat-panel__selection-case">
        <input :checked="props.shared" type="checkbox" @change="onSharedChange" />
        <span>{{ t("tokens.shared") }}</span>
      </label>
    </template>
    <button
      type="button"
      class="chat-panel__selection-close"
      v-tip="t('chat.cancel')"
      :aria-label="t('chat.cancel')"
      @click="emit('clear')"
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </div>
</template>
