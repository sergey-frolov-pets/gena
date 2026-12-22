<script setup lang="ts">
/**
 * Модалка проекта: создать, переименовать, задать цвет и описание.
 *
 * У существующего проекта — вкладки: настройки, саммари всех диалогов,
 * беклог (markdown) и артефакты. Форму держит у себя, наружу уходит
 * результат; генерацию саммари считает вызывающий.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import ArtifactList from "@/components/ArtifactList.vue";
import { useLocale } from "@/i18n";
import { projectColor } from "@/lib/project/project-color";
import { PROJECT_NAME_LIMIT } from "@/lib/project/projects";
import { DEFAULT_PROJECT_BACKLOG } from "@/lib/context/summary";
import { renderMarkdown } from "@/lib/markdown/markdown";
import { diffBacklogLines, type BacklogConflict } from "@/lib/app/backlog-sync";
import type { Project } from "@/storage/types";
import type { ArtifactSource } from "@/domain/artifact";

const props = defineProps<{
  open: boolean;
  /** Проект для правки; null — создаём новый. */
  project: Project | null;
  /** Саммари покрывает текущие диалоги — кнопка зелёная. */
  summaryFresh?: boolean;
  /** Идёт расчёт саммари проекта. */
  summaryBusy?: boolean;
  /**
   * Подключения Gena: при создании можно положить проект на сервер.
   * Показываются только тем, у кого есть право управлять проектами.
   */
  servers?: { id: string; name: string }[];
  /** Владелец / гость с полным доступом — создание на сервере и удаление. */
  canManageRemote?: boolean;
  /** Беклог разошёлся с сервером: показываем дифф и спрашиваем, что оставить. */
  backlogConflict?: BacklogConflict | null;
}>();

const emit = defineEmits<{
  save: [{
    name: string;
    color: string;
    description: string;
    context: string;
    backlog: string;
    injectSummary: boolean;
    injectBacklog: boolean;
    roles: { id: string; name: string }[];
    /** Куда создать: пусто — локально, иначе id подключения. */
    serverId: string | null;
  }];
  cancel: [];
  remove: [id: string];
  /** Перейти к диалогу-источнику артефакта. */
  openSource: [ArtifactSource];
  /** Считать или открыть саммари проекта. */
  summarize: [];
  /** Решение по расхождению беклога: своё или серверное. */
  backlogResolve: ["local" | "server"];
}>();


const { t } = useLocale();

const COLORS = ["#7c5cff", "#2f9e6e", "#c2410c", "#0f766e", "#b45309", "#be185d"];

const name = ref("");
const description = ref("");
const context = ref("");
const backlog = ref("");
const backlogPreview = ref(false);
const injectSummary = ref(false);
const injectBacklog = ref(false);
const roles = ref<{ id: string; name: string }[]>([]);
const roleDraft = ref("");
const color = ref("");
/** Что набрано в поле hex: может быть недописано, поэтому отдельно от `color`. */
const hex = ref("");
/** Куда создать новый проект: "" — устройство, иначе id сервера. */
const placeServerId = ref("");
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
type ProjectTab = "settings" | "summary" | "backlog" | "artifacts";
const tab = ref<ProjectTab>("settings");
const showTabs = computed(() => !isNew.value);
const title = computed(() => (isNew.value ? t("project.createTitle") : t("project.editTitle")));
const preview = computed(() => color.value || projectColor(props.project?.id ?? name.value));
const canSave = computed(() => name.value.trim().length > 0);
/** Выбор сервера при создании: есть право и хотя бы одно подключение. */
const showPlace = computed(
  () => isNew.value && props.canManageRemote !== false && (props.servers?.length ?? 0) > 0,
);
/** Серверный проект: имя на сервере правит только тот, у кого есть право. */
const remoteLocked = computed(
  () => Boolean(props.project?.serverId) && props.canManageRemote === false,
);
const canRemove = computed(() => !isNew.value && !remoteLocked.value);
const serverLabel = computed(() => {
  const id = props.project?.serverId;
  if (!id) return "";
  return props.servers?.find((server) => server.id === id)?.name || id;
});

const summaryHtml = computed(() => {
  const text = props.project?.summary?.text?.trim() ?? "";
  if (!text) return "";
  return renderMarkdown(text, { copy: t("chat.copyMessage") });
});

const backlogHtml = computed(() => {
  const text = backlog.value.trim();
  if (!text) return "";
  return renderMarkdown(text, { copy: t("chat.copyMessage") });
});

/** Дифф: `removed` — есть только на устройстве, `added` — только на сервере. */
const backlogDiff = computed(() =>
  props.backlogConflict
    ? diffBacklogLines(props.backlogConflict.local, props.backlogConflict.remote)
    : [],
);

const wide = computed(() => tab.value === "artifacts" || tab.value === "backlog" || tab.value === "summary");

watch(
  () => props.open,
  (open) => {
    if (!open) {
      window.removeEventListener("keydown", onKeydown);
      return;
    }
    tab.value = "settings";
    backlogPreview.value = false;
    name.value = props.project?.name ?? "";
    description.value = props.project?.description ?? "";
    context.value = props.project?.context ?? "";
    backlog.value = props.project?.backlog?.trim() ? props.project.backlog : DEFAULT_PROJECT_BACKLOG;
    injectSummary.value = Boolean(props.project?.injectSummary);
    injectBacklog.value = Boolean(props.project?.injectBacklog);
    roles.value = (props.project?.roles ?? []).map((role) => ({ ...role }));
    roleDraft.value = "";
    color.value = props.project?.color ?? "";
    hex.value = color.value;
    placeServerId.value = "";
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
  if (tab.value === "artifacts" || tab.value === "summary") return;
  if (!canSave.value) return;
  emit("save", {
    name: name.value,
    color: color.value,
    description: description.value,
    context: context.value,
    backlog: backlog.value,
    injectSummary: injectSummary.value,
    injectBacklog: injectBacklog.value,
    roles: roles.value,
    serverId: isNew.value && placeServerId.value ? placeServerId.value : null,
  });
}

function remove(): void {
  if (props.project && canRemove.value) emit("remove", props.project.id);
}
</script>

<template>
  <div v-if="open" class="pmodal" role="dialog" aria-modal="true" :aria-label="title">
    <div class="pmodal__backdrop" @click="emit('cancel')" />
    <form ref="cardEl" class="pmodal__card" :class="{ 'is-wide': wide }" @submit.prevent="save">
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
          :class="{ 'is-on': tab === 'summary', 'is-fresh': summaryFresh }"
          role="tab"
          :aria-selected="tab === 'summary'"
          @click="tab = 'summary'"
        >
          {{ t("project.tabSummary") }}
        </button>
        <button
          type="button"
          class="pmodal__tab"
          :class="{ 'is-on': tab === 'backlog' }"
          role="tab"
          :aria-selected="tab === 'backlog'"
          @click="tab = 'backlog'"
        >
          {{ t("project.tabBacklog") }}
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
          :readonly="remoteLocked"
          required
        />
      </label>

      <label v-if="showPlace" class="pmodal__field">
        <span class="pmodal__label">{{ t("project.place") }}</span>
        <select v-model="placeServerId" class="pmodal__input" :aria-label="t('project.place')">
          <option value="">{{ t("project.placeLocal") }}</option>
          <option v-for="server in servers" :key="server.id" :value="server.id">
            {{ t("project.placeServer", { name: server.name }) }}
          </option>
        </select>
        <p class="pmodal__hint">{{ t("project.placeHint") }}</p>
      </label>

      <p v-else-if="serverLabel" class="pmodal__hint pmodal__place">
        {{ t("project.onServer", { name: serverLabel }) }}
      </p>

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

      <div class="pmodal__field">
        <span class="pmodal__label">{{ t("project.roles") }}</span>
        <div v-for="role in roles" :key="role.id" class="pmodal__check">
          <span>{{ role.name }}</span>
          <button type="button" class="pmodal__btn" @click="roles = roles.filter((item) => item.id !== role.id)">×</button>
        </div>
        <input v-model="roleDraft" class="pmodal__input" type="text" :placeholder="t('project.roleName')" />
        <button
          type="button"
          class="pmodal__btn"
          @click="roleDraft.trim() && (roles = [...roles, { id: `role-${Date.now()}`, name: roleDraft.trim() }], roleDraft = '')"
        >
          {{ t("project.roleAdd") }}
        </button>
      </div>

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
        <span class="pmodal__label">{{ t("project.injectTitle") }}</span>
        <p class="pmodal__hint">{{ t("project.injectHint") }}</p>
        <label class="pmodal__check">
          <input v-model="injectSummary" type="checkbox" />
          <span>{{ t("project.injectSummary") }}</span>
        </label>
        <label class="pmodal__check">
          <input v-model="injectBacklog" type="checkbox" />
          <span>{{ t("project.injectBacklog") }}</span>
        </label>
      </div>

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

      <div v-if="tab === 'summary' && project" class="pmodal__pane">
        <p class="pmodal__hint">{{ t("project.summaryHint") }}</p>
        <button
          type="button"
          class="pmodal__btn pmodal__summary-btn"
          :class="{ 'is-fresh': summaryFresh }"
          :disabled="summaryBusy"
          @click="emit('summarize')"
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
            <path d="M8 13h8M8 17h6M8 9h2" />
          </svg>
          {{
            summaryBusy
              ? t("chat.ctx.summarizing")
              : summaryFresh
                ? t("chat.ctx.summaryOpen")
                : t("project.summarize")
          }}
        </button>
        <div v-if="summaryHtml" class="pmodal__md md-body" v-html="summaryHtml" />
        <p v-else class="pmodal__muted">{{ t("chat.ctx.summaryEmpty") }}</p>
      </div>

      <div v-if="tab === 'backlog'" class="pmodal__pane">
        <div v-if="backlogConflict" class="pmodal__conflict">
          <div class="pmodal__conflict-head">
            <strong>{{ t("project.backlogConflict") }}</strong>
            <div class="pmodal__conflict-actions">
              <button
                type="button"
                class="pmodal__btn"
                @click="emit('backlogResolve', 'local')"
              >
                {{ t("project.backlogKeepLocal") }}
              </button>
              <button
                type="button"
                class="pmodal__btn pmodal__btn--primary"
                @click="emit('backlogResolve', 'server')"
              >
                {{ t("project.backlogTakeServer") }}
              </button>
            </div>
          </div>
          <p class="pmodal__muted">{{ t("project.backlogDiffLegend") }}</p>
          <pre class="pmodal__conflict-diff"><span
            v-for="(line, index) in backlogDiff"
            :key="index"
            :class="'is-' + line.kind"
          >{{ line.text || " " }}
</span></pre>
        </div>
        <div class="pmodal__backlog-bar">
          <span class="pmodal__hint">{{ t("project.backlogHint") }}</span>
          <button
            type="button"
            class="pmodal__btn"
            :aria-pressed="backlogPreview"
            @click="backlogPreview = !backlogPreview"
          >
            {{ backlogPreview ? t("project.backlogEdit") : t("project.backlogPreview") }}
          </button>
        </div>
        <textarea
          v-if="!backlogPreview"
          v-model="backlog"
          class="pmodal__input pmodal__textarea pmodal__backlog"
          rows="14"
          :placeholder="t('project.backlogHint')"
          :aria-label="t('project.tabBacklog')"
        ></textarea>
        <div v-else-if="backlogHtml" class="pmodal__md md-body" v-html="backlogHtml" />
        <p v-else class="pmodal__muted">{{ t("project.backlogEmpty") }}</p>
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
          v-if="canRemove && tab === 'settings'"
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
        <button
          v-if="tab === 'settings' || tab === 'backlog'"
          type="submit"
          class="pmodal__btn is-primary"
          :disabled="!canSave"
        >
          {{ t("project.save") }}
        </button>
        <button
          v-else-if="tab === 'artifacts'"
          type="button"
          class="pmodal__btn is-primary"
          @click="emit('cancel')"
        >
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
  flex-wrap: wrap;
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

.pmodal__tab.is-fresh {
  color: var(--ok);
}

.pmodal__tab.is-fresh.is-on {
  border-bottom-color: var(--ok);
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

.pmodal__hint {
  margin: 0;
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.4;
}

.pmodal__place {
  margin-top: -4px;
}

.pmodal__input[readonly] {
  opacity: 0.75;
  cursor: default;
}

.pmodal__check {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 0.88rem;
  color: var(--text);
  cursor: pointer;
}

/* Глобальный `input { width: 100%; padding: … }` растягивал чекбокс
   на всю строку и уводил подпись вправо — как в ConnectionsView. */
.pmodal__check input {
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  margin: 3px 0 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  accent-color: var(--accent);
  cursor: pointer;
}

.pmodal__muted {
  margin: 0;
  color: var(--muted);
  font-size: 0.9rem;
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

.pmodal__backlog {
  min-height: 280px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.85rem;
  line-height: 1.45;
}

.pmodal__backlog-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Расхождение с сервером: дифф и выбор версии — до правки беклога. */
.pmodal__conflict {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--warn-border, #c98a1b);
  border-radius: 9px;
  background: var(--warn-bg, rgba(201, 138, 27, 0.08));
}

.pmodal__conflict-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.pmodal__conflict-actions {
  display: flex;
  gap: 6px;
}

.pmodal__conflict .pmodal__muted {
  margin: 0;
  font-size: 0.82rem;
}

.pmodal__conflict-diff {
  margin: 0;
  max-height: 220px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 7px;
  background: var(--panel-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.82rem;
  line-height: 1.4;
  white-space: pre-wrap;
}

.pmodal__conflict-diff .is-removed {
  color: #c2410c;
}

.pmodal__conflict-diff .is-added {
  color: #2f9e6e;
}

.pmodal__md {
  max-height: 360px;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  font-size: 0.9rem;
  line-height: 1.45;
}

.pmodal__summary-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
}

.pmodal__summary-btn.is-fresh {
  border-color: var(--ok);
  color: var(--ok);
  background: color-mix(in srgb, var(--ok) 12%, transparent);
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
