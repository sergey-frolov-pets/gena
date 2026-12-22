<script setup lang="ts">
/**
 * Доработка артефакта серверного проекта.
 * Сохранение пишет новую ревизию. Устаревшая база не перезаписывает чужой коммит.
 */
import { computed, onMounted, ref, watch } from "vue";
import { clientFor, GenaServerError } from "@/lib/server/gena-server";
import type { ServerGitRevision } from "@/lib/server/gena-server";
import { getServer } from "@/storage/db";
import type { Project } from "@/storage/types";
import { useLocale } from "@/i18n";

const props = defineProps<{
  project: Project;
  path: string;
  canWrite: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t } = useLocale();
const rev = ref("");
const author = ref("");
const at = ref(0);
const text = ref("");
const base = ref("");
const message = ref("");
const history = ref<ServerGitRevision[]>([]);
const viewing = ref("");
const error = ref("");
const conflict = ref(false);
const currentText = ref("");
const busy = ref(false);

const when = computed(() => (at.value ? new Date(at.value).toLocaleString() : ""));

async function client() {
  if (!props.project.serverId || !props.project.remoteId) return null;
  const server = await getServer(props.project.serverId);
  if (!server) return null;
  return clientFor(server);
}

async function load(revId = ""): Promise<void> {
  error.value = "";
  const api = await client();
  if (!api || !props.project.remoteId) {
    error.value = t("messenger.gitMissing");
    return;
  }
  try {
    const file = await api.getProjectGitFile(props.project.remoteId, props.path, revId);
    rev.value = file.rev;
    text.value = file.content;
    if (!revId) {
      base.value = file.rev;
      conflict.value = false;
    }
    viewing.value = revId;
  } catch (err) {
    if (err instanceof GenaServerError && err.status === 404 && !revId) {
      rev.value = "";
      text.value = "";
      base.value = "";
      viewing.value = "";
    } else {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }
  try {
    const items = await api.projectGitHistory(props.project.remoteId, props.path);
    history.value = items.items ?? [];
    const head = history.value[0];
    if (head && (!revId || head.rev === rev.value)) {
      author.value = head.author;
      at.value = head.at;
    } else {
      const shown = history.value.find((item) => item.rev === (revId || rev.value));
      author.value = shown?.author ?? "";
      at.value = shown?.at ?? 0;
    }
  } catch {
    history.value = [];
  }
}

async function save(): Promise<void> {
  if (!props.canWrite || busy.value || viewing.value) return;
  const note = message.value.trim();
  if (!note) {
    error.value = t("messenger.gitNeedMessage");
    return;
  }
  const api = await client();
  if (!api || !props.project.remoteId) return;
  busy.value = true;
  error.value = "";
  try {
    const file = await api.saveProjectGitFile(props.project.remoteId, {
      path: props.path,
      content: text.value,
      base: base.value,
      message: note,
    });
    rev.value = file.rev;
    base.value = file.rev;
    text.value = file.content;
    message.value = "";
    conflict.value = false;
    await load();
  } catch (err) {
    if (err instanceof GenaServerError && err.status === 409) {
      conflict.value = true;
      try {
        const current = await api.getProjectGitFile(props.project.remoteId, props.path);
        currentText.value = current.content;
      } catch {
        currentText.value = "";
      }
      error.value = t("messenger.gitConflict");
    } else {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    busy.value = false;
  }
}

async function restore(oldRev: string): Promise<void> {
  if (!props.canWrite || busy.value) return;
  const api = await client();
  if (!api || !props.project.remoteId) return;
  busy.value = true;
  error.value = "";
  try {
    await api.restoreProjectGitFile(props.project.remoteId, {
      path: props.path,
      rev: oldRev,
      base: base.value,
      message: t("messenger.gitRestore"),
    });
    await load();
  } catch (err) {
    if (err instanceof GenaServerError && err.status === 409) {
      conflict.value = true;
      error.value = t("messenger.gitConflict");
    } else {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void load();
});

watch(
  () => [props.project.id, props.path],
  () => {
    void load();
  },
);
</script>

<template>
  <section class="git-art" :aria-label="path">
    <header class="git-art__head">
      <strong>{{ path }}</strong>
      <button type="button" @click="emit('close')">{{ t("messenger.gitBack") }}</button>
    </header>
    <p class="git-art__meta">
      {{ t("messenger.gitRevision") }}: {{ rev || "—" }}
      <template v-if="author"> · {{ author }}</template>
      <template v-if="when"> · {{ when }}</template>
    </p>
    <textarea
      v-model="text"
      class="git-art__text"
      :readonly="!canWrite || Boolean(viewing) || conflict"
    />
    <label v-if="canWrite && !viewing && !conflict" class="git-art__note">
      <span>{{ t("messenger.gitMessage") }}</span>
      <input v-model="message" type="text" :placeholder="t('messenger.gitMessage')" />
    </label>
    <button v-if="canWrite && !viewing && !conflict" type="button" :disabled="busy" @click="save">
      {{ t("messenger.gitSave") }}
    </button>
    <p v-if="!canWrite" class="git-art__meta">{{ t("messenger.gitReadOnly") }}</p>

    <div v-if="conflict" class="git-art__conflict">
      <p>{{ t("messenger.gitConflict") }}</p>
      <p>{{ t("messenger.gitCurrent") }}</p>
      <pre>{{ currentText }}</pre>
      <p>{{ t("messenger.gitBase") }}: {{ base || "—" }}</p>
      <button type="button" @click="load()">{{ t("messenger.gitReload") }}</button>
    </div>

    <p class="git-art__meta">{{ t("messenger.gitHistory") }}</p>
    <div v-for="item in history" :key="item.rev" class="git-art__rev">
      <button type="button" @click="load(item.rev)">{{ item.rev.slice(0, 8) }} · {{ item.message }}</button>
      <small>{{ item.author }} · {{ new Date(item.at).toLocaleString() }}</small>
      <button v-if="canWrite" type="button" @click="restore(item.rev)">{{ t("messenger.gitRestore") }}</button>
    </div>
    <p v-if="error" class="git-art__error">{{ error }}</p>
  </section>
</template>

<style scoped>
.git-art {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  min-height: 0;
}
.git-art__head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.git-art__head button,
.git-art button {
  align-self: flex-start;
  border: 1px solid var(--border);
  background: var(--panel-2);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
}
.git-art__meta,
.git-art__error {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}
.git-art__text {
  min-height: 220px;
  resize: vertical;
  font: inherit;
}
.git-art__note {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.git-art__conflict pre {
  white-space: pre-wrap;
  margin: 0;
}
.git-art__rev {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
</style>
