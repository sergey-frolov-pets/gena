<script setup lang="ts">
/**
 * Файлы проекта: тот же склад, что артефакты, в виде списка для скачивания.
 */
import { ref, watch } from "vue";
import { useLocale } from "@/i18n";
import { downloadArtifact, listProjectArtifacts } from "@/lib/app/artifacts";
import { formatBytes, type Artifact } from "@/domain/artifact";
import type { Project } from "@/storage/types";

const props = defineProps<{
  project: Project;
}>();

const { t } = useLocale();

const items = ref<Artifact[]>([]);
const loading = ref(false);
const error = ref("");
const busyId = ref("");

async function reload(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    const answer = await listProjectArtifacts(props.project);
    items.value = answer.items;
    if (answer.error) error.value = answer.error;
  } catch (cause) {
    items.value = [];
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

watch(
  () => props.project.id,
  () => {
    void reload();
  },
  { immediate: true },
);
</script>

<template>
  <div class="files">
    <p v-if="loading" class="files__note">{{ t("messenger.filesLoading") }}</p>
    <p v-else-if="items.length === 0 && !error" class="files__note">{{ t("messenger.filesEmpty") }}</p>
    <p v-if="error" class="files__note" role="alert">{{ error }}</p>
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      class="files__row"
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
.files__row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  text-align: start;
  border: 0;
  background: transparent;
  padding: 8px;
}
.files__row small {
  color: var(--muted);
}
</style>
