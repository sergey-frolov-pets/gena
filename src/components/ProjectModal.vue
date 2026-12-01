<script setup lang="ts">
/**
 * Модалка проекта: создать, переименовать, задать цвет и описание.
 *
 * Форму держит у себя, наружу уходит только результат — так стор не знает
 * про черновики полей. Удаление просит подтверждение у вызывающего.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import ArtifactList from "@/components/ArtifactList.vue";
import { useLocale } from "@/i18n";
import { projectColor } from "@/lib/project-color";
import { PROJECT_NAME_LIMIT } from "@/lib/projects";
import type { Project } from "@/storage/types";
import type { ArtifactSource } from "@/domain/artifact";

const props = defineProps<{
  open: boolean;
  /** Проект для правки; null — создаём новый. */
  project: Project | null;
}>();

const emit = defineEmits<{
  save: [{ name: string; color: string; description: string; context: string }];
  cancel: [];
  remove: [id: string];
  /** Перейти к диалогу-источнику артефакта. */
  openSource: [ArtifactSource];
}>();


const { t } = useLocale();

const COLORS = ["#7c5cff", "#2f9e6e", "#c2410c", "#0f766e", "#b45309", "#be185d"];

const name = ref("");
const description = ref("");
const context = ref("");
const color = ref("");
/** Что набрано в поле hex: может быть недописано, поэтому отдельно от `color`. */
const hex = ref("");
const cardEl = ref<HTMLElement | null>(null);

/** `#abc` → `#aabbcc`, регистр и пробелы не важны; не hex — null. */
function normalizeHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(raw)) return `#${raw.replace(/./g, (ch) => ch + ch)}`;
  if (/^[0-9a-f]{6}$/.test(raw)) return `#${raw}`;
  return null;
}

/** Свой цвет — любой hex вне готовой палитры. */
const isCustom = computed(() => color.value !== "" && !COLORS.includes(color.value));
/** Поле hex пустое или дописано до верного значения. */
const hexOk = computed(() => hex.value.trim() === "" || normalizeHex(hex.value) !== null);

const isNew = computed(() => props.project === null);
const tab = ref<"settings" | "artifacts">("settings");
const showTabs = computed(() => !isNew.value);
const title = computed(() => (isNew.value ? t("project.createTitle") : t("project.editTitle")));
const preview = computed(() => color.value || projectColor(props.project?.id ?? name.value));
const canSave = computed(() => name.value.trim().length > 0);

watch(
  () => props.open,
  (open) => {
    if (!open) {
      window.removeEventListener("keydown", onKeydown);
      return;
    }
    tab.value = "settings";
    name.value = props.project?.name ?? "";
    description.value = props.project?.description ?? "";
    context.value = props.project?.context ?? "";
    color.value = props.project?.color ?? "";
    hex.value = color.value;
    window.addEventListener("keydown", onKeydown);
    void Promise.resolve().then(() => {
      const input = cardEl.value?.querySelector<HTMLInputElement>("input[type=text]");
      input?.focus();
      input?.select();
    });
  },
  { immediate: true },
);

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("cancel");
  }
}

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));

/** Клик по готовому цвету: повторный клик по тому же — обратно к «авто». */
function pickPreset(option: string): void {
  const next = color.value === option ? "" : option;
  color.value = next;
  hex.value = next;
}

function onHexInput(event: Event): void {
  hex.value = (event.target as HTMLInputElement).value;
  const next = normalizeHex(hex.value);
  if (next) {
    color.value = next;
  } else if (hex.value.trim() === "") {
    color.value = "";
  }
}

/** Уход из поля: недописанный hex откатывается к последнему верному цвету. */
function onHexBlur(): void {
  const next = normalizeHex(hex.value);
  if (next) {
    color.value = next;
    hex.value = next;
  } else if (hex.value.trim() !== "") {
    hex.value = color.value;
  }
}

/** Системный пикер: всегда отдаёт `#rrggbb`. */
function onPickColor(event: Event): void {
  const next = normalizeHex((event.target as HTMLInputElement).value);
  if (!next) return;
  color.value = next;
  hex.value = next;
}

function save(): void {
  if (tab.value !== "settings") return;
  if (!canSave.value) return;
  emit("save", {
    name: name.value,
    color: color.value,
    description: description.value,
    context: context.value,
  });
}

function remove(): void {
  if (props.project) emit("remove", props.project.id);
}
</script>

<template>
  <div v-if="open" class="pmodal" role="dialog" aria-modal="true" :aria-label="title">
    <div class="pmodal__backdrop" @click="emit('cancel')" />
    <form ref="cardEl" class="pmodal__card" :class="{ 'is-wide': tab === 'artifacts' }" @submit.prevent="save">
      <h3 class="pmodal__title">{{ title }}</h3>

      <div v-if="showTabs" class="pmodal__tabs" role="tablist">
        <button
          type="button"
          class="pmodal__tab"
          :class="{ 'is-on': tab === 'settings' }"
          role="tab"
          :aria-selected="tab === 'settings'"
          @click="tab = 'settings'"
        >
          {{ t("project.tabSettings") }}
        </button>
        <button
          type="button"
          class="pmodal__tab"
          :class="{ 'is-on': tab === 'artifacts' }"
          role="tab"
          :aria-selected="tab === 'artifacts'"
          @click="tab = 'artifacts'"
        >
          {{ t("artifact.tab") }}
        </button>
      </div>

      <div v-show="tab === 'settings'" class="pmodal__pane">
      <label class="pmodal__field">
        <span class="pmodal__label">{{ t("project.name") }}</span>
        <input
          v-model="name"
          type="text"
          class="pmodal__input"
          :maxlength="PROJECT_NAME_LIMIT"
          :placeholder="t('project.name')"
          required
        />
      </label>

      <label class="pmodal__field">
        <span class="pmodal__label">{{ t("project.description") }}</span>
        <input
          v-model="description"
          type="text"
          class="pmodal__input"
          maxlength="500"
          :placeholder="t('project.description')"
        />
      </label>

      <label class="pmodal__field">
        <span class="pmodal__label">{{ t("project.context") }}</span>
        <textarea
          v-model="context"
          class="pmodal__input pmodal__textarea"
          rows="4"
          maxlength="4000"
          :placeholder="t('project.contextHint')"
        ></textarea>
      </label>

      <div class="pmodal__field">
        <span class="pmodal__label">{{ t("project.color") }}</span>
        <div class="pmodal__colors" role="radiogroup" :aria-label="t('project.color')">
          <button
            v-for="option in COLORS"
            :key="option"
            type="button"
            class="pmodal__color"
            :class="{ 'is-on': color === option }"
            :style="{ background: option }"
            role="radio"
            :aria-checked="color === option"
            :aria-label="option"
            @click="pickPreset(option)"
          ></button>
          <button
            type="button"
            class="pmodal__color pmodal__color--auto"
            :class="{ 'is-on': color === '' }"
            role="radio"
            :aria-checked="color === ''"
            @click="pickPreset('')"
          >
            <span :style="{ background: preview }"></span>
          </button>
          <label
            class="pmodal__color pmodal__color--custom"
            :class="{ 'is-on': isCustom }"
            :style="{ background: isCustom ? color : undefined }"
            role="radio"
            :aria-checked="isCustom"
            :aria-label="t('project.colorCustom')"
            :title="t('project.colorCustom')"
          >
            <input
              type="color"
              class="pmodal__picker"
              :value="preview"
              :aria-label="t('project.colorCustom')"
              @input="onPickColor"
            />
          </label>
        </div>
        <input
          class="pmodal__input pmodal__hex"
          :class="{ 'is-bad': !hexOk }"
          type="text"
          spellcheck="false"
          autocomplete="off"
          maxlength="7"
          placeholder="#a1b2c3"
          :value="hex"
          :aria-label="t('project.colorCustom')"
          :aria-invalid="!hexOk"
          @input="onHexInput"
          @blur="onHexBlur"
        />
      </div>

      </div>

      <div v-if="tab === 'artifacts' && project" class="pmodal__pane">
        <ArtifactList
          :project="project"
          :can-manage="true"
          @open-source="emit('openSource', $event)"
        />
      </div>

      <div class="pmodal__actions">
        <button
          v-if="!isNew && tab === 'settings'"
          type="button"
          class="pmodal__btn pmodal__btn--danger"
          @click="remove"
        >
          {{ t("project.delete") }}
        </button>
        <span class="pmodal__spacer"></span>
        <button type="button" class="pmodal__btn" @click="emit('cancel')">
          {{ t("project.cancel") }}
        </button>
        <button v-if="tab === 'settings'" type="submit" class="pmodal__btn is-primary" :disabled="!canSave">
          {{ t("project.save") }}
        </button>
        <button v-else type="button" class="pmodal__btn is-primary" @click="emit('cancel')">
          {{ t("artifact.close") }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.pmodal {
  position: fixed;
  inset: 0;
  z-index: 9600;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.pmodal__backdrop {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 55%);
  backdrop-filter: blur(2px);
}

.pmodal__card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(460px, 100%);
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 18px 48px rgb(0 0 0 / 32%);
}

.pmodal__card.is-wide {
  width: min(640px, 100%);
}

.pmodal__tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border);
}

.pmodal__tab {
  padding: 6px 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}

.pmodal__tab.is-on {
  border-bottom-color: var(--accent);
  color: var(--text);
}

.pmodal__pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pmodal__title {
  margin: 0;
  font-size: 1rem;
}

.pmodal__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pmodal__label {
  font-size: 0.8rem;
  color: var(--muted);
}

.pmodal__input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.9rem;
}

.pmodal__input:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.pmodal__textarea {
  resize: vertical;
  min-height: 84px;
}

.pmodal__colors {
  display: flex;
  gap: 8px;
}

.pmodal__color {
  width: 26px;
  height: 26px;
  border: 2px solid transparent;
  border-radius: 50%;
  cursor: pointer;
}

.pmodal__color.is-on {
  border-color: var(--text);
  box-shadow: 0 0 0 2px var(--panel) inset;
}

.pmodal__color--auto {
  display: grid;
  place-items: center;
  border: 1px dashed var(--border);
  background: transparent;
}

.pmodal__color--auto span {
  width: 12px;
  height: 12px;
  border-radius: 50%;
}

/* Свой цвет: радужный кружок, поверх него невидимый системный пикер. */
.pmodal__color--custom {
  position: relative;
  overflow: hidden;
  border-color: var(--border);
  background: conic-gradient(#ff5f5f, #ffd75f, #6bde8a, #5fd7ff, #7c5cff, #ff5fd7, #ff5f5f);
}

.pmodal__picker {
  position: absolute;
  inset: -8px;
  width: 200%;
  height: 200%;
  padding: 0;
  border: 0;
  opacity: 0;
  cursor: pointer;
}

.pmodal__hex {
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.85rem;
}

.pmodal__hex.is-bad {
  border-color: var(--danger);
}

.pmodal__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.pmodal__spacer {
  flex: 1;
}

.pmodal__btn {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.86rem;
  cursor: pointer;
}

.pmodal__btn.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}

.pmodal__btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.pmodal__btn--danger {
  border-color: var(--danger);
  color: var(--danger);
}
</style>
