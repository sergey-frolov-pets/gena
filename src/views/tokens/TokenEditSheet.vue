<script setup lang="ts">
/**
 * Окно одной маски: новая запись или правка. На телефоне — шторка снизу.
 *
 * Ошибка сохранения видна здесь же, набранное при этом не теряется.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useLocale } from "@/i18n";
import { removeToken, saveToken, tokenIsCommon, type TokenEntry } from "@/lib/tokens/registry";
import { useViewport } from "@/ui/composables/useViewport";
import ConfirmModal from "@/components/ConfirmModal.vue";
import { describeTokenError } from "./describe-error";

/** `entry` нет — создаётся новая маска. */
const props = defineProps<{ entry?: TokenEntry }>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "saved", id: string): void;
  (e: "deleted"): void;
}>();

const { t } = useLocale();

const initial = {
  name: props.entry?.name ?? "",
  value: props.entry?.value ?? "",
  variants: (props.entry?.variants ?? []).join("\n"),
  note: props.entry?.note ?? "",
  caseSensitive: props.entry?.caseSensitive === true,
  // Новая маска из справочника общая: диалога-хозяина у неё нет.
  shared: props.entry ? tokenIsCommon(props.entry) : true,
};
const form = reactive({ ...initial });
/** Снять «общую» можно только у записи с чатом: иначе она пропала бы отовсюду. */
const canChangeShared = Boolean(
  props.entry && (props.entry.sessionId || !tokenIsCommon(props.entry)),
);

const error = ref("");
const saving = ref(false);
const confirmOpen = ref(false);
const valueEl = ref<HTMLTextAreaElement | null>(null);
const cardEl = ref<HTMLElement | null>(null);
const opener = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);

const dirty = computed(() =>
  (Object.keys(initial) as (keyof typeof initial)[]).some((key) => form[key] !== initial[key]),
);

/** Шторка держится над клавиатурой: fixed inset:0 на телефоне уезжает под неё. */
const wrapStyle = ref<Record<string, string>>({});
useViewport({
  onSync: () => {
    const viewport = window.visualViewport;
    wrapStyle.value = {
      top: `${Math.round(viewport?.offsetTop ?? 0)}px`,
      height: `${Math.round(viewport?.height ?? window.innerHeight)}px`,
    };
  },
});

async function submit(): Promise<void> {
  if (saving.value) return;
  error.value = "";
  saving.value = true;
  try {
    const saved = await saveToken({
      id: props.entry?.id,
      name: form.name,
      value: form.value,
      variants: form.variants.split("\n"),
      note: form.note,
      caseSensitive: form.caseSensitive,
      shared: form.shared,
    });
    emit("saved", saved.id);
  } catch (e) {
    error.value = describeTokenError(e, t);
  } finally {
    saving.value = false;
  }
}

async function confirmDelete(): Promise<void> {
  confirmOpen.value = false;
  if (!props.entry) return;
  error.value = "";
  try {
    await removeToken(props.entry.id);
    emit("deleted");
  } catch (e) {
    error.value = describeTokenError(e, t);
  }
}

/** Промах мимо окна не должен стирать набранное: закрываем только без правок. */
function closeIfClean(): void {
  if (!dirty.value) emit("close");
}

function onKeydown(event: KeyboardEvent): void {
  if (confirmOpen.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeIfClean();
    return;
  }
  if (event.key !== "Tab" || !cardEl.value) return;
  // Фокус ходит по кругу внутри окна.
  const items = [
    ...cardEl.value.querySelectorAll<HTMLElement>("button:not(:disabled), input, textarea"),
  ];
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  // При правке клавиатуру не поднимаем: сначала человек смотрит, что внутри.
  void nextTick(() => (props.entry ? cardEl.value : valueEl.value)?.focus());
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
  opener?.focus?.();
});
</script>

<template>
  <Teleport to="body">
    <div class="mask-edit" :style="wrapStyle">
      <div class="mask-edit__backdrop" @click="closeIfClean" />
      <form
        ref="cardEl"
        class="mask-edit__card"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="t(entry ? 'tokens.editTitle' : 'tokens.new')"
        @submit.prevent="submit"
      >
        <header class="mask-edit__head">
          <h3>{{ t(entry ? "tokens.editTitle" : "tokens.new") }}</h3>
          <button
            type="button"
            class="mask-edit__close"
            :aria-label="t('tokens.cancel')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="mask-edit__body">
          <label class="mask-edit__field">
            <span>{{ t("tokens.value") }}</span>
            <textarea
              ref="valueEl"
              v-model="form.value"
              rows="2"
              :placeholder="t('tokens.valueHint')"
            />
          </label>
          <label class="mask-edit__field">
            <span>{{ t("tokens.name") }}</span>
            <input
              v-model="form.name"
              type="text"
              maxlength="80"
              autocomplete="off"
              :placeholder="t('tokens.nameHint')"
            />
          </label>
          <label class="mask-edit__field">
            <span>{{ t("tokens.variants") }}</span>
            <textarea v-model="form.variants" rows="3" :placeholder="t('tokens.variantsHint')" />
          </label>
          <label class="mask-edit__field">
            <span>{{ t("tokens.note") }}</span>
            <input v-model="form.note" type="text" :placeholder="t('tokens.notePlaceholder')" />
          </label>
          <label class="mask-edit__check">
            <input v-model="form.caseSensitive" type="checkbox" />
            <span>{{ t("tokens.caseSensitive") }}</span>
          </label>
          <label v-if="canChangeShared" class="mask-edit__check">
            <input v-model="form.shared" type="checkbox" />
            <span>{{ t("tokens.sharedMask") }}</span>
          </label>
        </div>

        <p v-if="error" class="mask-edit__error" role="alert">{{ error }}</p>
        <footer class="mask-edit__foot">
          <button v-if="entry" type="button" class="danger" @click="confirmOpen = true">
            {{ t("tokens.delete") }}
          </button>
          <button type="submit" class="primary" :disabled="saving">{{ t("tokens.save") }}</button>
        </footer>
      </form>
    </div>
    <ConfirmModal
      :open="confirmOpen"
      :title="t('tokens.removeMask')"
      :message="t('tokens.sheet.removeQuestion', { name: entry?.name ?? '' })"
      :confirm-label="t('tokens.delete')"
      :cancel-label="t('tokens.cancel')"
      @confirm="confirmDelete"
      @cancel="confirmOpen = false"
    />
  </Teleport>
</template>

<style scoped>
.mask-edit {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 100%;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mask-edit__backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
}

.mask-edit__card {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(480px, 100%);
  max-height: calc(100% - 32px);
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  outline: none;
}

.mask-edit__head,
.mask-edit__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
}

.mask-edit__head h3 {
  flex: 1 1 auto;
  margin: 0;
  font-size: 1.05rem;
}

.mask-edit__close {
  width: 44px;
  height: 44px;
  margin-inline-end: -10px;
  padding: 0;
  border: 0;
  background: none;
  font-size: 1.5rem;
}

.mask-edit__body {
  display: grid;
  gap: 14px;
  min-height: 0;
  padding: 2px 16px 10px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.mask-edit__field {
  display: grid;
  gap: 5px;
  margin: 0;
}

/* 16px: мельче — и Safari на iPhone увеличит страницу при фокусе. */
.mask-edit__field input,
.mask-edit__field textarea {
  background: var(--bg);
  font-size: 16px;
}

.mask-edit__field textarea {
  resize: vertical;
}

.mask-edit__check {
  min-height: 32px;
  color: var(--text);
  font-size: 0.9rem;
}

.mask-edit__error {
  margin: 0;
  padding: 0 16px;
  color: var(--danger);
  font-size: 0.88rem;
}

.mask-edit__foot {
  border-top: 1px solid var(--border);
}

.mask-edit__foot button {
  min-height: 44px;
  padding-inline: 18px;
}

.mask-edit__foot .primary {
  margin-inline-start: auto;
}

@media (max-width: 640px) {
  .mask-edit {
    align-items: flex-end;
  }

  .mask-edit__card {
    border-width: 1px 0 0;
    border-radius: 16px 16px 0 0;
  }

  .mask-edit__foot {
    padding-bottom: max(10px, env(safe-area-inset-bottom));
  }

  .mask-edit__foot .primary {
    flex: 1 1 auto;
  }
}
</style>
