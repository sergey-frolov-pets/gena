<script setup lang="ts">
/**
 * Артефакты проекта: список файлов, поиск, фильтр по типу, загрузка,
 * скачивание и ZIP, закрепление и удаление.
 *
 * Где хранится файл — решает проект: у серверного проекта артефакты общие
 * (сервер), у локального — в этом браузере. Компонент показывает источник
 * бейджем и не смешивает правила: всё это делает `lib/artifacts`.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import DocumentViewer from "@/components/DocumentViewer.vue";
import { useLocale } from "@/i18n";
import { markdownLabels } from "@/lib/markdown/chat-markdown";
import {
  viewerHtml,
  viewerKindOf,
  type ViewerKind,
  type ViewerLabels,
} from "@/lib/markdown/text-viewer";
import {
  canEditProjectLimits,
  deleteArtifact,
  downloadArtifact,
  downloadArtifactsZip,
  listProjectArtifacts,
  readArtifact,
  saveArtifact,
  saveProjectLimits,
  updateArtifactMeta,
  isServerProject,
} from "@/lib/app/artifacts";
import { getServer } from "@/storage/db";
import { clientFor } from "@/lib/server/gena-server";
import { artifactKind, formatBytes, type Artifact, type ArtifactKind, type ArtifactLimits, type ArtifactSource, type ArtifactStats } from "@/domain/artifact";
import type { Project } from "@/storage/types";

const props = defineProps<{
  project: Project;
  /** Есть право записи в проект: владелец или гость с полным доступом. */
  canManage?: boolean;
}>();

const emit = defineEmits<{
  /** Открыть диалог-источник артефакта (и подсветить сообщение). */
  (e: "open-source", target: ArtifactSource): void;
  /** Серверный проект: открыть доработку файла вместо просмотрщика. */
  (e: "open-git", path: string): void;
}>();

const { t } = useLocale();

const items = ref<Artifact[]>([]);
const limits = ref<ArtifactLimits>();
const stats = ref<ArtifactStats>();
const loading = ref(false);
const error = ref("");
const uploadError = ref("");
const search = ref("");
const kindFilter = ref<"all" | ArtifactKind>("all");
const selected = ref<string[]>([]);
const busyId = ref("");
/** Открытый документ: markdown, таблица или текст — в общем просмотрщике. */
const docViewer = ref<{ item: Artifact; kind: ViewerKind; text: string; blob: Blob } | null>(null);
const docLoading = ref(false);
const docError = ref("");
/** Картинка в лайтбоксе; object URL живёт до закрытия. */
const lightbox = ref("");
const lightboxId = ref("");
const notice = ref("");
let docRequest = 0;
const fileInput = ref<HTMLInputElement | null>(null);
const canEditLimits = ref(false);
const limitsOpen = ref(false);
const limitsBusy = ref(false);
const limitsNotice = ref("");
const limitForm = ref({ fileMb: 20, perProject: 500, totalMb: 512 });

const KINDS: ("all" | ArtifactKind)[] = ["all", "text", "document", "image", "archive", "other"];

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return items.value.filter((item) => {
    if (kindFilter.value !== "all" && (item.kind ?? artifactKind(undefined, item.mime, item.name)) !== kindFilter.value) {
      return false;
    }
    if (!query) return true;
    return item.name.toLowerCase().includes(query) || (item.note ?? "").toLowerCase().includes(query);
  });
});

const counts = computed(() => {
  const map: Record<string, number> = {};
  for (const item of items.value) {
    const kind = item.kind ?? artifactKind(undefined, item.mime, item.name);
    map[kind] = (map[kind] ?? 0) + 1;
  }
  return map;
});

const limitsText = computed(() => {
  if (!limits.value) return "";
  return `${formatBytes(limits.value.maxFileBytes)} / ${limits.value.maxPerProject} файлов`;
});

const allSelected = computed(
  () => filtered.value.length > 0 && filtered.value.every((item) => selected.value.includes(item.id)),
);

/** Подписи общего просмотрщика — те же ключи, что в ленте чата. */
const docLabels = computed<ViewerLabels>(() => ({
  expand: t("chat.docView.expand"),
  collapse: t("chat.docView.collapse"),
  source: t("chat.docView.source"),
  rendered: t("chat.docView.rendered"),
  download: t("artifact.download"),
  share: t("chat.attachShare"),
  close: t("artifact.close"),
  loading: t("chat.docView.loading"),
  error: t("chat.docView.error"),
  empty: t("chat.docView.empty"),
}));

const docHtml = computed(() =>
  docViewer.value
    ? viewerHtml(docViewer.value.kind, docViewer.value.text, markdownLabels(t), {
        name: docViewer.value.item.name,
      })
    : "",
);

async function reload(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    const answer = await listProjectArtifacts(props.project);
    items.value = answer.items;
    limits.value = answer.limits;
    stats.value = answer.stats;
    if (answer.error) error.value = t("artifact.error", { error: answer.error });
    selected.value = selected.value.filter((id) => answer.items.some((item) => item.id === id));
  } catch (e) {
    error.value = t("artifact.error", { error: e instanceof Error ? e.message : String(e) });
  } finally {
    loading.value = false;
  }
}

async function detectLimitRights(): Promise<void> {
  canEditLimits.value = await canEditProjectLimits(props.project);
}

onMounted(async () => {
  await reload();
  void detectLimitRights();
});

function openLimits(): void {
  const current = limits.value;
  limitForm.value = {
    fileMb: Math.round((current?.maxFileBytes ?? 20 << 20) / (1 << 20)),
    perProject: current?.maxPerProject ?? 500,
    totalMb: Math.round((current?.maxTotalBytes ?? 512 << 20) / (1 << 20)),
  };
  limitsNotice.value = "";
  limitsOpen.value = true;
}

async function saveLimits(): Promise<void> {
  limitsBusy.value = true;
  limitsNotice.value = "";
  try {
    const next = await saveProjectLimits(props.project, {
      maxFileBytes: Math.max(1, Math.round(limitForm.value.fileMb)) * (1 << 20),
      maxPerProject: Math.max(1, Math.round(limitForm.value.perProject)),
      maxTotalBytes: Math.max(1, Math.round(limitForm.value.totalMb)) * (1 << 20),
    });
    limits.value = next;
    limitsNotice.value = t("artifact.limitsSaved");
    limitsOpen.value = false;
  } catch (e) {
    limitsNotice.value = e instanceof Error ? e.message : String(e);
  } finally {
    limitsBusy.value = false;
  }
}

function toggleSelect(id: string): void {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((value) => value !== id)
    : [...selected.value, id];
}

function toggleAll(): void {
  selected.value = allSelected.value ? [] : filtered.value.map((item) => item.id);
}

function openUpload(): void {
  uploadError.value = "";
  fileInput.value?.click();
}

async function onFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (files.length === 0) return;
  uploadError.value = "";
  for (const file of files) {
    if (limits.value && file.size > limits.value.maxFileBytes) {
      uploadError.value = t("artifact.tooBig", { size: formatBytes(limits.value.maxFileBytes) });
      continue;
    }
    busyId.value = "upload";
    try {
      await saveArtifact(props.project, {
        name: file.name,
        blob: file,
        mime: file.type,
        origin: "upload",
      });
    } catch (e) {
      uploadError.value = e instanceof Error ? e.message : String(e);
    } finally {
      busyId.value = "";
    }
  }
  await reload();
}

async function download(item: Artifact): Promise<void> {
  busyId.value = item.id;
  try {
    await downloadArtifact(props.project, item);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busyId.value = "";
  }
}

async function downloadZip(): Promise<void> {
  const list = selected.value.length > 0
    ? items.value.filter((item) => selected.value.includes(item.id))
    : filtered.value;
  if (list.length === 0) return;
  busyId.value = "zip";
  try {
    await downloadArtifactsZip(props.project, list);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busyId.value = "";
  }
}

async function remove(item: Artifact): Promise<void> {
  if (typeof window !== "undefined" && !window.confirm(t("artifact.confirmDelete", { name: item.name }))) {
    return;
  }
  busyId.value = item.id;
  try {
    await deleteArtifact(props.project, item);
    if (docViewer.value?.item.id === item.id) closeDocViewer();
    if (lightboxId.value === item.id) closeLightbox();
    await reload();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busyId.value = "";
  }
}

async function togglePin(item: Artifact): Promise<void> {
  busyId.value = item.id;
  try {
    const next = await updateArtifactMeta(props.project, item, { pinned: !item.pinned });
    items.value = items.value.map((value) => (value.id === next.id ? next : value));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busyId.value = "";
  }
}

function closeDocViewer(): void {
  // Ответ в закрытое окно не должен вернуть содержимое.
  docRequest += 1;
  docViewer.value = null;
  docLoading.value = false;
  docError.value = "";
}

function closeLightbox(): void {
  if (lightbox.value) URL.revokeObjectURL(lightbox.value);
  lightbox.value = "";
  lightboxId.value = "";
}

/** Escape закрывает лайтбокс; слушатель живёт, пока он открыт (как в чате). */
function onLightboxKey(event: KeyboardEvent): void {
  if (event.key === "Escape") closeLightbox();
}

watch(lightbox, (open) => {
  if (open) window.addEventListener("keydown", onLightboxKey, { once: true });
  else window.removeEventListener("keydown", onLightboxKey);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onLightboxKey);
  if (lightbox.value) URL.revokeObjectURL(lightbox.value);
});

/**
 * Текст для просмотрщика. У серверного проекта сначала берём файл из git,
 * а если его там ещё нет — сохранённый артефакт. Иначе markdown не открывается:
 * список показывает артефакты, а git-файл с тем же именем может отсутствовать.
 */
async function readOpenBlob(item: Artifact): Promise<Blob> {
  if (isServerProject(props.project) && props.project.serverId && props.project.remoteId) {
    try {
      const server = await getServer(props.project.serverId);
      if (server) {
        const file = await (await clientFor(server)).getProjectGitFile(props.project.remoteId, item.name);
        return new Blob([file.content], { type: item.mime || "text/plain" });
      }
    } catch {
      // Файла в git нет или сервер git не ответил — открываем сам артефакт.
    }
  }
  return readArtifact(props.project, item);
}

/**
 * Открыть артефакт: текст — в общий просмотрщик (рендер markdown, таблица,
 * «Исходник», «На весь экран»), картинка — в лайтбокс, остальное — скачиваем.
 * Поведение то же, что у вложений в ленте чата.
 */
async function openArtifact(item: Artifact): Promise<void> {
  const kind = viewerKindOf(item.name, item.mime);
  if (!kind) {
    if (artifactKind(item.kind, item.mime, item.name) === "image") {
      await openLightbox(item);
      return;
    }
    await download(item);
    return;
  }
  const request = ++docRequest;
  busyId.value = item.id;
  docViewer.value = { item, kind, text: "", blob: new Blob() };
  docLoading.value = true;
  docError.value = "";
  notice.value = "";
  try {
    const blob = await readOpenBlob(item);
    const text = await blob.text();
    if (request !== docRequest) return;
    docViewer.value = { item, kind, text, blob };
  } catch (e) {
    if (request !== docRequest) return;
    docError.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (request === docRequest) {
      docLoading.value = false;
      busyId.value = "";
    }
  }
}

async function openLightbox(item: Artifact): Promise<void> {
  busyId.value = item.id;
  try {
    const blob = await readOpenBlob(item);
    closeLightbox();
    lightboxId.value = item.id;
    lightbox.value = URL.createObjectURL(blob);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busyId.value = "";
  }
}

function downloadDocViewer(): void {
  const current = docViewer.value;
  if (current) void download(current.item);
}

/** «Поделиться» — через navigator.share, как вложение в ленте; нет API — скачиваем. */
async function shareDocViewer(): Promise<void> {
  const current = docViewer.value;
  if (!current) return;
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  if (!nav || typeof nav.share !== "function" || typeof File !== "function") {
    notice.value = t("chat.attachShareUnsupported");
    await download(current.item);
    return;
  }
  const file = new File([current.blob], current.item.name, {
    type: current.blob.type || current.item.mime || "application/octet-stream",
  });
  const payload: ShareData = { files: [file], title: current.item.name };
  if (typeof nav.canShare === "function" && !nav.canShare(payload)) {
    notice.value = t("chat.attachShareUnsupported");
    await download(current.item);
    return;
  }
  notice.value = "";
  try {
    await nav.share(payload);
  } catch (e) {
    if ((e as DOMException | undefined)?.name !== "AbortError") {
      notice.value = t("chat.attachShareError");
    }
  }
}

function kindLabel(kind: string): string {
  return t(("artifact." + kind) as never);
}

function icon(kind: string): string {
  switch (kind) {
    case "image":
      return "🖼";
    case "document":
      return "📄";
    case "text":
      return "📝";
    case "archive":
      return "📦";
    default:
      return "📎";
  }
}
</script>

<template>
  <section class="art">
    <div class="art__bar">
      <input
        v-model="search"
        type="search"
        class="art__search"
        :placeholder="t('artifact.search')"
        :aria-label="t('artifact.search')"
      />
      <button
        v-if="canManage"
        type="button"
        class="art__btn is-primary"
        :disabled="busyId === 'upload'"
        @click="openUpload"
      >
        {{ t("artifact.upload") }}
      </button>
      <input ref="fileInput" type="file" multiple hidden @change="onFiles" />
    </div>

    <div class="art__chips" role="group" :aria-label="t('artifact.all')">
      <button
        v-for="kind in KINDS"
        :key="kind"
        type="button"
        class="art__chip"
        :class="{ 'is-on': kindFilter === kind }"
        @click="kindFilter = kind"
      >
        {{ kind === "all" ? t("artifact.all") : kindLabel(kind) }}
        <span v-if="kind !== 'all' && counts[kind]" class="art__chip-count">{{ counts[kind] }}</span>
      </button>
    </div>

    <div class="art__tools">
      <label v-if="filtered.length" class="art__check">
        <input type="checkbox" :checked="allSelected" @change="toggleAll" />
        <span>{{ selected.length ? t("artifact.selected", { n: selected.length }) : t("artifact.all") }}</span>
      </label>
      <span class="art__spacer"></span>
      <span v-if="limitsText" class="art__limits">{{ t("artifact.limits", { text: limitsText }) }}</span>
      <button v-if="canEditLimits" type="button" class="art__btn" @click="openLimits">
        {{ t("artifact.editLimits") }}
      </button>
      <button
        type="button"
        class="art__btn"
        :disabled="busyId === 'zip' || filtered.length === 0"
        @click="downloadZip"
      >
        {{ t("artifact.zip") }}
      </button>
    </div>

    <form v-if="limitsOpen" class="art__limits-form" @submit.prevent="saveLimits">
      <label class="art__limit">
        <span>{{ t("artifact.limitFile") }}</span>
        <input v-model.number="limitForm.fileMb" type="number" min="1" max="1024" />
      </label>
      <label class="art__limit">
        <span>{{ t("artifact.limitPerProject") }}</span>
        <input v-model.number="limitForm.perProject" type="number" min="1" max="10000" />
      </label>
      <label class="art__limit">
        <span>{{ t("artifact.limitTotal") }}</span>
        <input v-model.number="limitForm.totalMb" type="number" min="1" max="102400" />
      </label>
      <div class="art__limit-actions">
        <button type="submit" class="art__btn is-primary" :disabled="limitsBusy">
          {{ t("artifact.saveLimits") }}
        </button>
        <button type="button" class="art__btn" @click="limitsOpen = false">
          {{ t("artifact.cancel") }}
        </button>
      </div>
    </form>
    <p v-if="limitsNotice" class="art__muted">{{ limitsNotice }}</p>
    <p v-if="error" class="art__error">{{ error }}</p>
    <p v-if="uploadError" class="art__error">{{ uploadError }}</p>
    <p v-if="loading" class="art__muted">{{ t("artifact.loading") }}</p>
    <p v-else-if="filtered.length === 0" class="art__muted">{{ t("artifact.empty") }}</p>

    <ul v-else class="art__list">
      <li v-for="item in filtered" :key="item.id" class="art__item">
        <input
          type="checkbox"
          class="art__pick"
          :checked="selected.includes(item.id)"
          :aria-label="item.name"
          @change="toggleSelect(item.id)"
        />
        <button type="button" class="art__open" :title="item.name" @click="openArtifact(item)">
          <span class="art__icon" aria-hidden="true">{{ icon(item.kind ?? artifactKind(undefined, item.mime, item.name)) }}</span>
          <span class="art__name">
            {{ item.name }}
            <span v-if="item.version > 1" class="art__version">{{ t("artifact.version", { n: item.version }) }}</span>
          </span>
          <span class="art__meta">
            {{ formatBytes(item.bytes) }}
            <span v-if="item.storage" class="art__badge" :class="'is-' + item.storage">
              {{ item.storage === "server" ? t("artifact.server") : t("artifact.local") }}
            </span>
            <span v-if="item.pinned" class="art__badge is-pin">★</span>
          </span>
          <span v-if="item.note" class="art__note">{{ item.note }}</span>
        </button>
        <div class="art__actions">
          <button
            v-if="item.sessionId"
            type="button"
            class="art__icon-btn"
            :title="t('artifact.toSource')"
            @click="emit('open-source', { sessionId: item.sessionId, messageId: item.messageId, serverId: project.serverId })"
          >
            ↗
          </button>
          <button type="button" class="art__icon-btn" :title="t('artifact.download')" :disabled="busyId === item.id" @click="download(item)">
            ↓
          </button>
          <button
            v-if="canManage"
            type="button"
            class="art__icon-btn"
            :title="item.pinned ? t('artifact.unpin') : t('artifact.pin')"
            :disabled="busyId === item.id"
            @click="togglePin(item)"
          >
            ★
          </button>
          <button
            v-if="canManage"
            type="button"
            class="art__icon-btn is-danger"
            :title="t('artifact.delete')"
            :disabled="busyId === item.id"
            @click="remove(item)"
          >
            ×
          </button>
        </div>
      </li>
    </ul>

    <p v-if="notice" class="art__muted">{{ notice }}</p>

    <div
      v-if="lightbox"
      class="art__lightbox"
      role="dialog"
      aria-modal="true"
      @click="closeLightbox"
    >
      <img :src="lightbox" alt="" />
    </div>

    <DocumentViewer
      :open="Boolean(docViewer)"
      :name="docViewer?.item.name ?? ''"
      :html="docHtml"
      :source="docViewer?.text ?? ''"
      :loading="docLoading"
      :error="docError"
      :labels="docLabels"
      @close="closeDocViewer"
      @download="downloadDocViewer"
      @share="shareDocViewer"
    />

    <p v-if="stats" class="art__muted">
      {{ t("artifact.stats", { count: stats.projectCount, size: formatBytes(stats.projectBytes) }) }}
    </p>
  </section>
</template>

<style scoped>
.art {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 220px;
}

.art__bar {
  display: flex;
  gap: 8px;
}

.art__search {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.9rem;
}

.art__search:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.art__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.art__chip {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-size: 0.78rem;
  cursor: pointer;
}

.art__chip.is-on {
  border-color: var(--accent);
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.art__chip-count {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.art__tools {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--muted);
}

.art__check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.art__spacer {
  flex: 1;
}

.art__limits {
  font-variant-numeric: tabular-nums;
}

.art__btn {
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.82rem;
  cursor: pointer;
  white-space: nowrap;
}

.art__btn.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}

.art__btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.art__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 46vh;
  overflow: auto;
}

.art__item {
  display: flex;
  align-items: flex-start;
  min-width: max-content;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 10px;
}

.art__item:hover {
  border-color: var(--border);
  background: var(--panel-2);
}

.art__pick {
  flex: none;
  margin-top: 3px;
  /* Общий style.css растягивает все input на width: 100%:
     сбрасываем, иначе чекбокс съедает строку и текст уезжает. */
  width: auto;
  height: auto;
  margin: 0;
  padding: 0;
  accent-color: var(--accent);
}

.art__check input[type="checkbox"] {
  width: auto;
  height: auto;
  margin: 0;
  padding: 0;
  accent-color: var(--accent);
}

.art__open {
  flex: 1 1 auto;
  /* Не сжимать ниже содержимого: имя всегда в одну строку целиком,
     при нехватке места появляется горизонтальная прокрутка списка. */
  min-width: max-content;
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-areas:
    "icon name meta"
    "icon note note";
  gap: 2px 8px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.art__icon {
  grid-area: icon;
  font-size: 1rem;
}

.art__name {
  grid-area: name;
  /* Имя целиком в одной строке, без обрезки и переносов. */
  white-space: nowrap;
  font-size: 0.88rem;
  line-height: 1.25;
}

.art__version {
  margin-left: 6px;
  font-size: 0.7rem;
  color: var(--muted);
}

.art__meta {
  grid-area: meta;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.art__badge {
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid var(--border);
  font-size: 0.66rem;
}

.art__badge.is-server {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border));
}

.art__badge.is-pin {
  color: var(--accent);
}

.art__note {
  grid-area: note;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.7rem;
  color: var(--muted);
}

.art__actions {
  display: inline-flex;
  gap: 2px;
  flex: none;
}

.art__icon-btn {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.art__icon-btn:hover {
  border-color: var(--border);
  color: var(--text);
}

.art__icon-btn.is-danger:hover {
  color: var(--danger);
  border-color: var(--danger);
}

.art__limits-form {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
}

.art__limit {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.72rem;
  color: var(--muted);
}

.art__limit input {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
}

.art__limit-actions {
  grid-column: 1 / -1;
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.art__lightbox {
  position: fixed;
  inset: 0;
  z-index: 9985;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgb(0 0 0 / 78%);
  cursor: zoom-out;
}

.art__lightbox img {
  max-width: 100%;
  max-height: 100%;
  border-radius: 10px;
  box-shadow: 0 24px 64px rgb(0 0 0 / 38%);
}

.art__error {
  margin: 0;
  color: var(--danger);
  font-size: 0.8rem;
}

.art__muted {
  margin: 0;
  color: var(--muted);
  font-size: 0.78rem;
}
</style>
