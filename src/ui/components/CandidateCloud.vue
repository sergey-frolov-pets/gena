<script setup lang="ts">
/**
 * Облачко кандидата автоподсветки: имя токена, «Другое», «Игнорировать».
 *
 * Стоит над подсвеченным словом тем же способом, что и облачко тапа по
 * значению (`useFieldPick`): координаты считает композабл, разметка только
 * показывает кнопки. Имя в шапке — предложенное; тап по нему скрывает все
 * вхождения значения сразу. «Другое» открывает поле для своего имени.
 */
import { nextTick, ref, watch } from "vue";
import { useLocale } from "@/i18n";

const props = defineProps<{
  /** Предложенное имя токена: «сумма1». */
  name: string;
  /** Форму уже проигнорировали — вместо «Игнорировать» показываем «Вернуть». */
  ignored?: boolean;
  /** Куда встать; `null` — место ещё не посчитано. */
  anchor?: { left: number; top: number; below: boolean } | null;
}>();

const emit = defineEmits<{
  apply: [name: string];
  ignore: [];
  restore: [];
  close: [];
}>();

const { t } = useLocale();
const el = ref<HTMLElement | null>(null);
const nameEl = ref<HTMLInputElement | null>(null);
/** «Другое»: человек вводит своё имя вместо предложенного. */
const custom = ref(false);
const draftName = ref("");

watch(
  () => props.name,
  (value) => {
    if (!custom.value) draftName.value = value;
  },
  { immediate: true },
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

defineExpose({ el });
</script>

<template>
  <div
    ref="el"
    class="chat-panel__pick chat-panel__pick--candidate"
    :class="{ 'is-placed': props.anchor, 'is-below': props.anchor?.below }"
    :style="
      props.anchor
        ? { left: `${props.anchor.left}px`, top: `${props.anchor.top}px` }
        : undefined
    "
    role="group"
    :aria-label="t('chat.privacy.candidate')"
  >
    <div class="chat-panel__pick-col">
      <div class="chat-panel__pick-head">
        <button
          v-if="!custom"
          type="button"
          class="chat-panel__pick-bubble is-token"
          :title="t('chat.privacy.applyAll')"
          :aria-label="t('chat.privacy.applyAll')"
          @click="emit('apply', props.name)"
        >
          ⟦{{ props.name }}⟧
        </button>
        <button
          v-else
          type="button"
          class="chat-panel__pick-bubble is-token"
          :title="t('chat.privacy.applyAll')"
          @click="submitOther"
        >
          ⟦{{ draftName.trim() || props.name }}⟧
        </button>
        <button
          type="button"
          class="chat-panel__pick-close"
          :title="t('chat.close')"
          :aria-label="t('chat.close')"
          @click="emit('close')"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <form v-if="custom" class="cand-cloud__other" @submit.prevent="submitOther">
        <input
          ref="nameEl"
          v-model="draftName"
          type="text"
          class="cand-cloud__input"
          :placeholder="t('chat.privacy.tokenName')"
          :aria-label="t('chat.privacy.tokenName')"
          enterkeyhint="done"
        />
      </form>
      <div v-else class="cand-cloud__actions">
        <button type="button" class="cand-cloud__btn" @click="startOther">
          {{ t("chat.privacy.other") }}
        </button>
        <button
          v-if="!props.ignored"
          type="button"
          class="cand-cloud__btn is-muted"
          @click="emit('ignore')"
        >
          {{ t("chat.privacy.ignore") }}
        </button>
        <button
          v-else
          type="button"
          class="cand-cloud__btn is-muted"
          @click="emit('restore')"
        >
          {{ t("chat.privacy.unignore") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Действия облачка: две плоские кнопки под именем токена — на телефоне
   они должны быть крупнее текста, иначе палец их не поймает. */
.cand-cloud__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.cand-cloud__btn {
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.76rem;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
}

.cand-cloud__btn:hover,
.cand-cloud__btn:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.cand-cloud__btn.is-muted {
  color: var(--muted);
}

.cand-cloud__other {
  display: flex;
  align-items: center;
  gap: 4px;
}

.cand-cloud__input {
  width: 140px;
  padding: 4px 8px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.8rem;
}

@media (max-width: 720px) {
  .cand-cloud__btn {
    min-height: 34px;
    padding: 0 12px;
    font-size: 0.82rem;
  }
  .cand-cloud__input {
    width: 160px;
    min-height: 34px;
  }
}
</style>
