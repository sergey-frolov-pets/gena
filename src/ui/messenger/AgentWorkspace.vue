<script setup lang="ts">
/**
 * Файлы workspace агента: дерево слева, открытый файл справа.
 * Markdown показывается текстом, «Исходник» открывает правку.
 */
import { computed, ref, watch } from "vue";
import { useLocale } from "@/i18n";
import { downloadBlob } from "@/lib/app/artifacts";
import { renderMarkdown } from "@/lib/markdown/markdown";
import { clientFor } from "@/lib/server/gena-server";
import type { WorkspaceEntry } from "@/lib/server/gena-server";
import { getServer } from "@/storage/db";

const props = defineProps<{
  serverId: string;
}>();

const { t } = useLocale();

const folder = ref("");
const entries = ref<WorkspaceEntry[]>([]);
const openPath = ref("");
const text = ref("");
const binary = ref(false);
const sourceMode = ref(false);
const loading = ref(false);
const error = ref("");
const busy = ref(false);
const draftName = ref("");
const draftKind = ref<"file" | "dir" | "rename" | "">("");
const fileInput = ref<HTMLInputElement | null>(null);

const markdown = computed(() => /\.md(?:own)?$/i.test(openPath.value));
const previewHtml = computed(() => (markdown.value && !sourceMode.value ? renderMarkdown(text.value) : ""));

async function api() {
  const server = await getServer(props.serverId);
  if (!server) return null;
  return clientFor(server);
}

async function reload(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    const client = await api();
    if (!client) {
      entries.value = [];
      error.value = t("messenger.gitMissing");
      return;
    }
    const listed = await client.listWorkspace(folder.value);
    entries.value = [...(listed.items ?? [])].sort((left, right) => {
      if (left.dir !== right.dir) return left.dir ? -1 : 1;
      return left.name.localeCompare(right.name);
    });
  } catch (cause) {
    entries.value = [];
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

async function openEntry(entry: WorkspaceEntry): Promise<void> {
  if (entry.dir) {
    folder.value = entry.path;
    openPath.value = "";
    await reload();
    return;
  }
  error.value = "";
  try {
    const client = await api();
    if (!client) return;
    const file = await client.getWorkspaceFile(entry.path);
    openPath.value = file.path;
    binary.value = file.encoding === "base64";
    text.value = binary.value ? "" : file.content;
    sourceMode.value = !/\.md(?:own)?$/i.test(file.path);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

function parentPath(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

function joinPath(name: string): string {
  const clean = name.trim().replace(/\\/g, "/");
  if (!clean || clean.includes("/") || clean === "." || clean === "..") return "";
  return folder.value ? folder.value + "/" + clean : clean;
}

async function createDraft(): Promise<void> {
  const path = joinPath(draftName.value);
  if (!path || !draftKind.value) return;
  busy.value = true;
  error.value = "";
  try {
    const client = await api();
    if (!client) return;
    if (draftKind.value === "dir") await client.mkdirWorkspace(path);
    else if (draftKind.value === "file") await client.putWorkspaceFile(path, "");
    else if (draftKind.value === "rename" && openPath.value) {
      const next = parentPath(openPath.value) ? parentPath(openPath.value) + "/" + draftName.value.trim() : draftName.value.trim();
      await client.renameWorkspace(openPath.value, next);
      openPath.value = next;
    }
    draftKind.value = "";
    draftName.value = "";
    await reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function save(): Promise<void> {
  if (!openPath.value || binary.value) return;
  busy.value = true;
  error.value = "";
  try {
    const client = await api();
    if (!client) return;
    await client.putWorkspaceFile(openPath.value, text.value);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function removeOpen(): Promise<void> {
  if (!openPath.value) return;
  busy.value = true;
  error.value = "";
  try {
    const client = await api();
    if (!client) return;
    await client.deleteWorkspace(openPath.value);
    openPath.value = "";
    text.value = "";
    await reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function downloadOpen(): Promise<void> {
  if (!openPath.value) return;
  try {
    const client = await api();
    if (!client) return;
    const blob = await client.downloadWorkspace(openPath.value);
    downloadBlob(openPath.value.split("/").pop() || openPath.value, blob);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function upload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  busy.value = true;
  error.value = "";
  try {
    const client = await api();
    if (!client) return;
    const path = joinPath(file.name);
    if (!path) return;
    const buffer = new Uint8Array(await file.arrayBuffer());
    let binaryText = "";
    const chunk = 0x8000;
    for (let i = 0; i < buffer.length; i += chunk) {
      binaryText += String.fromCharCode(...buffer.subarray(i, i + chunk));
    }
    await client.putWorkspaceFile(path, btoa(binaryText), "base64");
    await reload();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.serverId,
  () => {
    folder.value = "";
    openPath.value = "";
    void reload();
  },
  { immediate: true },
);
</script>

<template>
  <div class="workspace">
    <aside class="workspace__tree">
      <div class="workspace__bar">
        <button v-if="folder" type="button" @click="folder = parentPath(folder); openPath = ''; reload()">{{ t("messenger.filesUp") }}</button>
        <button type="button" @click="draftKind = 'file'">{{ t("messenger.workspaceNewFile") }}</button>
        <button type="button" @click="draftKind = 'dir'">{{ t("messenger.workspaceNewFolder") }}</button>
        <button type="button" @click="fileInput?.click()">{{ t("messenger.workspaceUpload") }}</button>
        <input ref="fileInput" class="workspace__file" type="file" @change="upload" />
      </div>
      <form v-if="draftKind" class="workspace__draft" @submit.prevent="createDraft">
        <input v-model="draftName" type="text" :placeholder="t('messenger.workspaceName')" />
        <button type="submit" :disabled="busy">{{ t("messenger.workspaceSave") }}</button>
      </form>
      <p v-if="loading" class="workspace__note">{{ t("messenger.filesLoading") }}</p>
      <p v-else-if="entries.length === 0" class="workspace__note">{{ t("messenger.workspaceEmpty") }}</p>
      <button
        v-for="entry in entries"
        :key="entry.path"
        type="button"
        class="workspace__row"
        :class="{ 'is-on': entry.path === openPath }"
        @click="openEntry(entry)"
      >
        {{ entry.dir ? entry.name + "/" : entry.name }}
      </button>
    </aside>
    <section class="workspace__filepane">
      <p v-if="error" class="workspace__note" role="alert">{{ error }}</p>
      <p v-if="!openPath" class="workspace__note">{{ t("messenger.workspacePick") }}</p>
      <template v-else>
        <header class="workspace__bar">
          <strong>{{ openPath }}</strong>
          <button v-if="markdown" type="button" @click="sourceMode = !sourceMode">
            {{ sourceMode ? t("messenger.workspacePreview") : t("messenger.workspaceSource") }}
          </button>
          <button type="button" :disabled="busy || binary" @click="save">{{ t("messenger.workspaceSave") }}</button>
          <button type="button" @click="draftKind = 'rename'; draftName = openPath.split('/').pop() || ''">{{ t("messenger.workspaceRename") }}</button>
          <button type="button" @click="downloadOpen">{{ t("messenger.workspaceDownload") }}</button>
          <button type="button" :disabled="busy" @click="removeOpen">{{ t("messenger.workspaceDelete") }}</button>
        </header>
        <div v-if="markdown && !sourceMode" class="workspace__preview" v-html="previewHtml" />
        <textarea v-else-if="!binary" v-model="text" class="workspace__text" />
        <p v-else class="workspace__note">{{ t("messenger.workspaceBinary") }}</p>
      </template>
    </section>
  </div>
</template>

<style scoped>
.workspace {
  display: grid;
  grid-template-columns: minmax(180px, 280px) 1fr;
  min-height: 0;
  height: 100%;
}
.workspace__tree,
.workspace__filepane {
  min-height: 0;
  overflow: auto;
  padding: 8px;
}
.workspace__tree {
  border-inline-end: 1px solid var(--line, #ccc);
}
.workspace__bar,
.workspace__draft {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-bottom: 8px;
}
.workspace__bar button,
.workspace__draft button {
  border: 1px solid var(--line, #ccc);
  background: transparent;
  padding: 4px 8px;
}
.workspace__file {
  display: none;
}
.workspace__row {
  display: block;
  width: 100%;
  border: 0;
  background: transparent;
  text-align: start;
  padding: 6px 4px;
}
.workspace__row.is-on {
  font-weight: 600;
}
.workspace__note {
  color: var(--muted);
}
.workspace__text {
  width: 100%;
  min-height: 280px;
  resize: vertical;
}
.workspace__preview {
  overflow: auto;
}
@media (max-width: 720px) {
  .workspace {
    grid-template-columns: 1fr;
  }
}
</style>
