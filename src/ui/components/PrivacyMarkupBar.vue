<script setup lang="ts">
/**
 * Полоска решения по фрагменту ПД над полем ввода.
 *
 * Облачко у слова на телефоне прыгает под пальцем и закрывает текст, поэтому
 * на узкой ширине решение принимается здесь: что нашли (фрагмент целиком),
 * под каким именем скрыть (подсказки — только того же типа), своё имя, игнор.
 * Сама полоска ничего не считает: имена приходят готовыми, действия уходят
 * событиями в ChatView, как у облачка кандидата.
 */
import { nextTick, ref, watch } from "vue";
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Найденный фрагмент целиком: «250 000 ₽», «+7 999 000-00-00». */
  value: string;
  /** Предложенное имя токена. */
  name: string;
  /** Форму уже проигнорировали — вместо «Игнорировать» показываем «Вернуть». */
  ignored?: boolean;
  /** Имена токенов того же типа из справочника диалога. */
  chips?: readonly string[];
  /**
   * Обычное слово без находки: имя сразу вводится, подсказок и игнора нет —
   * детектор про это слово ничего не знает, игнорировать нечего.
   */
  word?: boolean;
}>();

const emit = defineEmits<{
  apply: [name: string];
  ignore: [];
  restore: [];
  close: [];
}>();

const { t } = useLocale();
const nameEl = ref<HTMLInputElement | null>(null);

/** Кнопки не отбирают фокус у поля ввода — иначе на телефоне прыгает клавиатура. */
function keepFocus(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest('button')) event.preventDefault();
}
/** «Другое»: человек вводит своё имя вместо предложенного. */
const custom = ref(!!props.word);
const draftName = ref("");

watch(
  () => props.name,
  (value) => {
    if (!custom.value) draftName.value = value;
  },
  { immediate: true },
);

// Другой фрагмент — другое решение: поле своего имени не переносим.
watch(
  () => props.value,
  () => {
    const typing = nameEl.value !== null && document.activeElement === nameEl.value;
    if (typing) return;
    custom.value = false;
  },
);

function startOther(): void {
  custom.value = true;
  if (!draftName.value) draftName.value = props.name;
  void nextTick(() => {
    nameEl.value?.focus();
    nameEl.value?.select();
  });
}

function submitOther(): void {
  const text = draftName.value.trim();
  if (!text) return;
  custom.value = false;
  emit("apply", text);
}
</script>

<template>
  <div class="privacy-bar" @pointerdown="keepFocus" role="group" :aria-label="t('chat.privacy.candidate')">
    <div class="privacy-bar__row">
      <span class="privacy-bar__value" :title="props.value">{{ props.value }}</span>
      <button
        v-if="props.name && !props.word"
        type="button"
        class="privacy-bar__chip is-name"
        :title="t('chat.privacy.applyAll')"
        @click="emit('apply', props.name)"
      >
        ⟦{{ props.name }}⟧
      </button>
      <button
        type="button"
        class="privacy-bar__close"
        :title="t('chat.close')"
        :aria-label="t('chat.close')"
        @click="emit('close')"
      >
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>

    <div class="privacy-bar__row">
      <div v-if="(props.chips ?? []).length" class="privacy-bar__strip">
        <button
          v-for="chip in props.chips ?? []"
          :key="chip"
          type="button"
          class="privacy-bar__chip"
          :title="t('chat.privacy.applyAll')"
          @click="emit('apply', chip)"
        >
          {{ chip }}
        </button>
      </div>
      <button
        v-if="!props.word"
        type="button"
        class="privacy-bar__chip is-quiet"
        @click="startOther"
      >
        {{ t("chat.privacy.other") }}
      </button>
      <template v-if="props.name && !props.word">
        <button
          v-if="!props.ignored"
          type="button"
          class="privacy-bar__chip is-quiet"
          @click="emit('ignore')"
        >
          {{ t("chat.privacy.ignore") }}
        </button>
        <button v-else type="button" class="privacy-bar__chip is-quiet" @click="emit('restore')">
          {{ t("chat.privacy.unignore") }}
        </button>
      </template>
    </div>

    <form v-if="custom" class="privacy-bar__form" @submit.prevent="submitOther">
      <input
        ref="nameEl"
        v-model="draftName"
        type="text"
        class="privacy-bar__input"
        :placeholder="t('chat.privacy.tokenName')"
        :aria-label="t('chat.privacy.tokenName')"
        enterkeyhint="done"
      />
      <button type="submit" class="privacy-bar__chip is-name">
        {{ t("chat.privacy.hide") }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.privacy-bar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 100%;
  box-sizing: border-box;
  margin: 0 0 6px;
  padding: 4px 6px 4px 10px;
  border: 1px solid rgba(59, 130, 246, 0.45);
  border-radius: 10px;
  background: rgba(59, 130, 246, 0.1);
}

.privacy-bar__row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.privacy-bar__strip {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  /* Край гаснет: видно, что имена листаются, а не обрезаны. */
  mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent 100%);
}

.privacy-bar__strip::-webkit-scrollbar {
  display: none;
}

.privacy-bar__value {
  flex: 0 1 auto;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}

.privacy-bar__chip {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.privacy-bar__chip.is-name {
  border-color: rgba(59, 130, 246, 0.55);
  background: rgba(59, 130, 246, 0.16);
}

.privacy-bar__chip.is-quiet {
  color: var(--muted);
}

.privacy-bar__chip:hover,
.privacy-bar__chip:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.privacy-bar__close {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.privacy-bar__form {
  display: flex;
  align-items: center;
  gap: 6px;
}

.privacy-bar__input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 13px;
}

.privacy-bar__input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

</style>
