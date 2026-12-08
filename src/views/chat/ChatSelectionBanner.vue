<script setup lang="ts">
import { ref } from "vue";
import { useLocale } from "@/i18n";

/**
 * Панель под полем для выделения в композере: заменить на известный токен,
 * пройти по вхождениям, создать или переименовать токен.
 *
 * Действия остаются у родителя — компонент показывает состояние и сообщает
 * о нажатиях. Фокус на поле имени родитель запрашивает через `focusName()`.
 */
const props = defineProps<{
  /** Выделенный фрагмент. */
  fragment: string;
  /** Имя токена, которым фрагмент станет. */
  token: string;
  /** Область действия токена, если известна. */
  scope: string;
  /** Есть запись справочника или токен под выделением. */
  hasMatch: boolean;
  /** Выделен ровно канонический токен. */
  alreadyToken: boolean;
  /** Сколько вхождений в диалоге. */
  occurrenceTotal: number;
  /** Текущее вхождение, с нуля. */
  occurrenceIndex: number;
  /** Диалог токеновый — можно заменять все вхождения. */
  tokenSession: boolean;
  /** Имя нового или переименовываемого токена. */
  name: string;
  /** Учитывать регистр при создании. */
  caseSensitive: boolean;
  /** Новый токен общий для всех диалогов. */
  shared: boolean;
  /** Подсказки имён: справочник и имена этого диалога. */
  groups: { dictionary: string[]; dialog: string[] };
  /** Есть ли что предлагать. */
  hasSuggestions: boolean;
  /** Почему замена всех вхождений недоступна. */
  blockedHint: string;
}>();

const emit = defineEmits<{
  "update:name": [value: string];
  "update:caseSensitive": [value: boolean];
  "update:shared": [value: boolean];
  /** Шаг по вхождениям: -1 назад, +1 вперёд. */
  step: [delta: number];
  replace: [];
  replaceAll: [];
  applyDialogName: [];
  create: [];
  dismiss: [];
}>();

const { t } = useLocale();
const nameEl = ref<HTMLInputElement | null>(null);

defineExpose({
  /** Поставить курсор в поле имени. */
  focusName(): void {
    nameEl.value?.focus();
  },
});

function onNameInput(event: Event): void {
  emit("update:name", (event.target as HTMLInputElement).value);
}

function onCaseChange(event: Event): void {
  emit("update:caseSensitive", (event.target as HTMLInputElement).checked);
}

function onSharedChange(event: Event): void {
  emit("update:shared", (event.target as HTMLInputElement).checked);
}

function onConfirm(): void {
  if (props.alreadyToken) emit("applyDialogName");
  else emit("create");
}
</script>

<template>
  <div
    class="chat-panel__selection"
    role="group"
    :aria-label="t('chat.tokens.selection')"
  >
    <span class="chat-panel__selection-text" :title="props.fragment">
      «{{ props.fragment }}»
    </span>
    <template v-if="props.hasMatch && !props.alreadyToken">
      <span class="chat-panel__selection-target">⟦{{ props.token }}⟧</span>
      <span v-if="props.occurrenceTotal > 1" class="chat-panel__selection-nav">
        <button
          type="button"
          class="chat-panel__selection-arrow"
          v-tip="t('chat.tokens.prevOccurrence')"
          :aria-label="t('chat.tokens.prevOccurrence')"
          @click="emit('step', -1)"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m14 6-6 6 6 6" />
          </svg>
        </button>
        <span class="chat-panel__selection-count">
          {{ t("chat.tokens.occurrence", { index: props.occurrenceIndex + 1, total: props.occurrenceTotal }) }}
        </span>
        <button
          type="button"
          class="chat-panel__selection-arrow"
          v-tip="t('chat.tokens.nextOccurrence')"
          :aria-label="t('chat.tokens.nextOccurrence')"
          @click="emit('step', 1)"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m10 6 6 6-6 6" />
          </svg>
        </button>
      </span>
      <span v-if="props.scope" class="chat-panel__selection-scope">{{ props.scope }}</span>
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
      <button
        v-if="props.occurrenceTotal > 1 && props.tokenSession"
        type="button"
        class="chat-panel__token-btn chat-panel__selection-all"
        @click="emit('replaceAll')"
      >
        {{ t("chat.tokens.replaceAll", { count: props.occurrenceTotal }) }}
      </button>
    </template>
    <template v-else>
      <input
        ref="nameEl"
        :value="props.name"
        class="chat-panel__selection-input"
        type="text"
        :placeholder="props.alreadyToken ? t('chat.tokens.dialogName') : t('tokens.name')"
        :aria-label="props.alreadyToken ? t('chat.tokens.dialogName') : t('tokens.name')"
        @input="onNameInput"
        @keydown.enter.prevent="onConfirm"
      />
      <button
        type="button"
        class="chat-panel__token-btn is-icon"
        v-tip="props.alreadyToken ? t('chat.tokens.dialogName') : t('chat.tokens.makeToken')"
        :aria-label="props.alreadyToken ? t('chat.tokens.dialogName') : t('chat.tokens.makeToken')"
        :disabled="!props.name.trim()"
        @click="onConfirm"
      >
        <svg v-if="props.alreadyToken" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m5 13 4 4L19 7" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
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
      <label v-if="!props.alreadyToken" class="chat-panel__selection-case">
        <input :checked="props.caseSensitive" type="checkbox" @change="onCaseChange" />
        <span>{{ t("tokens.caseSensitive") }}</span>
      </label>
      <label v-if="!props.alreadyToken" class="chat-panel__selection-case">
        <input :checked="props.shared" type="checkbox" @change="onSharedChange" />
        <span>{{ t("tokens.shared") }}</span>
      </label>
    </template>
    <span v-if="props.blockedHint" class="chat-panel__selection-hint">
      {{ props.blockedHint }}
    </span>
    <button
      type="button"
      class="chat-panel__selection-close"
      v-tip="t('chat.cancel')"
      :aria-label="t('chat.cancel')"
      @click="emit('dismiss')"
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </div>
</template>
