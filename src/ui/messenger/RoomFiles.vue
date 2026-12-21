<script setup lang="ts">
/**
 * Файлы проекта.
 * Локальный проект — список артефактов для скачивания.
 * Серверный — дерево папки репозитория, zip папки и история коммитов.
 */
import { computed, nextTick, ref, watch } from "vue";
import { useLocale } from "@/i18n";
import { downloadArtifact, downloadBlob, isServerProject, listProjectArtifacts } from "@/lib/app/artifacts";
import { clientFor, GenaServerError } from "@/lib/server/gena-server";
import type { ServerGitRevision } from "@/lib/server/gena-server";
import { getServer } from "@/storage/db";
import { formatBytes, type Artifact } from "@/domain/artifact";
import { folderEntries, gitGraphSource, parentFolder } from "@/domain/messenger/project-folder";
import type { Project } from "@/storage/types";
import GitArtifact from "./GitArtifact.vue";

const props = defineProps<{
  project: Project;
  canWrite?: boolean;
}>();

const { t } = useLocale();

const items = ref<Artifact[]>([]);
const files = ref<string[]>([]);
const commits = ref<ServerGitRevision[]>([]);
const folder = ref("");
const view = ref<"folder" | "repo">("folder");
const openPath = ref("");
const loading = ref(false);
const error = ref("");
const busyId = ref("");
const graphHost = ref<HTMLElement | null>(null);
const graphError = ref("");

const serverProject = computed(() => isServerProject(props.project));
const entries = computed(() => folderEntries(files.value, folder.value));
const crumbs = computed(() => {
  if (!folder.value) return [];
  const parts = folder.value.split("/");
  return parts.map((name, index) => ({
    name,
    path: parts.slice(0, index + 1).join("/"),
  }));
});

async function serverClient() {
  if (!props.project.serverId) return null;
  const server = await getServer(props.project.serverId);
  if (!server) return null;
  return clientFor(server);
}

async function reload(): Promise<void> {
  loading.value = true;
  error.value = "";
  openPath.value = "";
  folder.value = "";
  view.value = "folder";
  try {
    if (serverProject.value && props.project.remoteId) {
      const api = await serverClient();
      if (!api) {
        files.value = [];
        commits.value = [];
        error.value = t("messenger.gitMissing");
        return;
      }
      const listed = await api.listProjectGit(props.project.remoteId);
      files.value = listed.files ?? [];
      const log = await api.projectGitLog(props.project.remoteId);
      commits.value = log.items ?? [];
      return;
    }
    const answer = await listProjectArtifacts(props.project);
    items.value = answer.items;
    if (answer.error) error.value = answer.error;
  } catch (cause) {
    items.value = [];
    files.value = [];
    commits.value = [];
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

async function download(item: Artifact): Promise<void> {
  busyId.value = item.id;
  error.value = "";
  try {
    await downloadArtifact(props.project, item);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = "";
  }
}

async function downloadZip(path: string): Promise<void> {
  if (!props.project.remoteId) return;
  busyId.value = path || ".";
  error.value = "";
  try {
    const api = await serverClient();
    if (!api) throw new Error(t("messenger.gitMissing"));
    const blob = await api.fetchProjectGitZip(props.project.remoteId, path);
    const base = path ? path.split("/").pop() || props.project.name : props.project.name;
    downloadBlob(`${base}.zip`, blob);
  } catch (cause) {
    error.value = cause instanceof GenaServerError || cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = "";
  }
}

function openFolder(path: string): void {
  folder.value = path;
}

function openFile(path: string): void {
  openPath.value = path;
}

async function drawGraph(): Promise<void> {
  graphError.value = "";
  const host = graphHost.value;
  if (!host || view.value !== "repo") return;
  host.replaceChildren();
  if (commits.value.length === 0) return;
  try {
    const mermaid = (await import("mermaid")).default;
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "neutral" });
    const rendered = await mermaid.render("project-git-graph", gitGraphSource(commits.value));
    host.innerHTML = rendered.svg;
  } catch (cause) {
    graphError.value = cause instanceof Error ? cause.message : String(cause);
  }
}

watch(
  () => props.project.id,
  () => {
    void reload();
  },
  { immediate: true },
);

watch([view, commits, loading], async () => {
  if (view.value !== "repo" || loading.value) return;
  await nextTick();
  await drawGraph();
});
</script>

<template>
  <GitArtifact
    v-if="serverProject && openPath"
    :project="project"
    :path="openPath"
    :can-write="Boolean(canWrite)"
    @close="openPath = ''"
  />
  <div v-else-if="serverProject" class="files">
    <div class="files__modes" role="tablist">
      <button type="button" role="tab" :aria-selected="view === 'folder'" :class="{ 'is-on': view === 'folder' }" @click="view = 'folder'">
        {{ t("messenger.filesFolder") }}
      </button>
      <button type="button" role="tab" :aria-selected="view === 'repo'" :class="{ 'is-on': view === 'repo' }" @click="view = 'repo'">
        {{ t("messenger.filesRepo") }}
      </button>
    </div>
    <p v-if="loading" class="files__note">{{ t("messenger.filesLoading") }}</p>
    <p v-if="error" class="files__note" role="alert">{{ error }}</p>

    <template v-if="view === 'folder' && !loading">
      <div class="files__bar">
        <button v-if="folder" type="button" @click="folder = parentFolder(folder)">{{ t("messenger.filesUp") }}</button>
        <span class="files__path">
          <button type="button" @click="folder = ''">{{ t("messenger.filesRoot") }}</button>
          <template v-for="crumb in crumbs" :key="crumb.path">
            / <button type="button" @click="folder = crumb.path">{{ crumb.name }}</button>
          </template>
        </span>
        <button type="button" :disabled="busyId !== '' || files.length === 0" @click="downloadZip(folder)">
          {{ t("messenger.filesZip") }}
        </button>
      </div>
      <p v-if="entries.length === 0 && !error" class="files__note">{{ t("messenger.filesEmpty") }}</p>
      <div v-for="entry in entries" :key="entry.path" class="files__row">
        <button type="button" class="files__name" @click="entry.kind === 'dir' ? openFolder(entry.path) : openFile(entry.path)">
          {{ entry.kind === "dir" ? entry.name + "/" : entry.name }}
        </button>
        <button
          v-if="entry.kind === 'dir'"
          type="button"
          class="files__zip"
          :disabled="busyId !== ''"
          @click="downloadZip(entry.path)"
        >
          {{ t("messenger.filesZip") }}
        </button>
      </div>
    </template>

    <template v-else-if="view === 'repo' && !loading">
      <p v-if="commits.length === 0 && !error" class="files__note">{{ t("messenger.filesRepoEmpty") }}</p>
      <p v-if="graphError" class="files__note" role="alert">{{ graphError }}</p>
      <div ref="graphHost" class="files__graph" />
      <ol v-if="commits.length" class="files__log">
        <li v-for="commit in commits" :key="commit.rev">
          <strong>{{ commit.rev.slice(0, 7) }}</strong>
          {{ commit.message }}
          <small>{{ commit.author }} · {{ new Date(commit.at).toLocaleString() }}</small>
        </li>
      </ol>
    </template>
  </div>
  <div v-else class="files">
    <p v-if="loading" class="files__note">{{ t("messenger.filesLoading") }}</p>
    <p v-else-if="items.length === 0 && !error" class="files__note">{{ t("messenger.filesEmpty") }}</p>
    <p v-if="error" class="files__note" role="alert">{{ error }}</p>
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      class="files__row files__row--local"
      :disabled="busyId === item.id"
      @click="download(item)"
    >
      <span>{{ item.name }}</span>
      <small>{{ formatBytes(item.bytes) }} · {{ t("messenger.filesDownload") }}</small>
    </button>
  </div>
</template>

<style scoped>
.files {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow: auto;
  padding: 8px;
}
.files__note {
  margin: 0;
  padding: 8px 4px;
  color: var(--muted);
}
.files__modes,
.files__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 4px;
}
.files__modes button,
.files__bar button,
.files__zip {
  border: 1px solid var(--line, #ccc);
  background: transparent;
  padding: 4px 8px;
}
.files__modes button.is-on {
  font-weight: 600;
}
.files__path {
  flex: 1;
  min-width: 0;
}
.files__path button {
  border: 0;
  padding: 0;
}
.files__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 8px;
}
.files__row--local {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  border: 0;
  background: transparent;
  text-align: start;
}
.files__name {
  flex: 1;
  border: 0;
  background: transparent;
  text-align: start;
  padding: 4px 0;
}
.files__row small,
.files__log small {
  display: block;
  color: var(--muted);
}
.files__graph {
  overflow: auto;
  padding: 8px 4px;
}
.files__log {
  margin: 0;
  padding: 0 4px 8px 1.2em;
}
.files__log li {
  margin: 0 0 8px;
}
</style>
