<script setup lang="ts">
/**
 * Перенос справочника файлом: выгрузка и загрузка порознь, у каждой свой пароль.
 *
 * Формат файла и шифрование — в `lib/tokens/transfer.ts`.
 */
import { reactive, ref } from "vue";
import { useLocale } from "@/i18n";
import { importTokenEntries, tokenEntries, transferEntries } from "@/lib/tokens/registry";
import { findConflicts, type MergeConflict, type MergePolicy } from "@/lib/tokens/merge";
import {
  checkTransferPassword,
  exportTokenFile,
  importTokenFile,
  TRANSFER_MIN_PASSWORD,
  type TransferEntry,
} from "@/lib/tokens/transfer";
import { describeTokenError } from "./describe-error";

const { t } = useLocale();

const error = ref("");
const notice = ref("");
const exportPassword = ref("");
const exportPassword2 = ref("");
const importPassword = ref("");
/** Текст выбранного файла: расшифровываем только по кнопке. */
const importText = ref("");
const importName = ref("");
const pending = ref<TransferEntry[] | null>(null);
const conflicts = ref<MergeConflict[]>([]);
const perEntry = ref(false);
const decisions = reactive<Record<string, MergePolicy>>({});
const importing = ref(false);
const exporting = ref(false);

function describe(e: unknown): string {
  return describeTokenError(e, t);
}

/** Проверка пароля файла: пустой, короткий и несовпадающий — разные подсказки. */
function checkFilePassword(password: string, repeated?: string): void {
  const problem = checkTransferPassword(password);
  if (problem) throw Object.assign(new Error(problem), { code: problem });
  if (repeated !== undefined && password !== repeated) {
    throw Object.assign(new Error("password_mismatch"), { code: "password_mismatch" });
  }
}

function fileName(): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  return `gena-tokens-${stamp}.json`;
}

function download(name: string, text: string): void {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function runExport(): Promise<void> {
  error.value = "";
  notice.value = "";
  exporting.value = true;
  try {
    checkFilePassword(exportPassword.value, exportPassword2.value);
    const entries = transferEntries();
    if (entries.length === 0) {
      throw Object.assign(new Error("no_entries"), { code: "no_entries" });
    }
    const file = await exportTokenFile(entries, exportPassword.value);
    download(fileName(), file);
    exportPassword.value = "";
    exportPassword2.value = "";
    notice.value = t("tokens.transfer.exported", { count: entries.length });
  } catch (e) {
    error.value = describe(e);
  } finally {
    exporting.value = false;
  }
}

function pickFile(event: Event): void {
  error.value = "";
  notice.value = "";
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // Иначе повторный выбор того же файла не вызовет change.
  input.value = "";
  if (!file) return;
  importName.value = file.name;
  importText.value = "";
  // Новый файл — прежние совпадения к нему не относятся.
  pending.value = null;
  conflicts.value = [];
  perEntry.value = false;
  void file
    .text()
    .then((text) => {
      if (importName.value === file.name) importText.value = text;
    })
    .catch(() => {
      error.value = t("tokens.error.bad_file");
    });
}

async function runImport(): Promise<void> {
  error.value = "";
  notice.value = "";
  if (!importText.value) return;
  importing.value = true;
  try {
    checkFilePassword(importPassword.value);
    const incoming = await importTokenFile(importText.value, importPassword.value);
    const found = findConflicts(tokenEntries.value, incoming);
    pending.value = incoming;
    if (found.length === 0) {
      await applyImport(() => "replace");
      return;
    }
    conflicts.value = found;
    perEntry.value = false;
    for (const key of Object.keys(decisions)) delete decisions[key];
    for (const conflict of found) decisions[conflict.nameKey] = "replace";
  } catch (e) {
    error.value = describe(e);
  } finally {
    importing.value = false;
  }
}

async function applyImport(decide: (conflict: MergeConflict) => MergePolicy): Promise<void> {
  if (!pending.value) return;
  const summary = await importTokenEntries(pending.value, decide);
  notice.value = t("tokens.transfer.imported", {
    added: summary.added,
    replaced: summary.replaced,
    kept: summary.kept,
  });
  pending.value = null;
  conflicts.value = [];
  perEntry.value = false;
  importText.value = "";
  importName.value = "";
  importPassword.value = "";
}

async function importReplaceAll(): Promise<void> {
  error.value = "";
  try {
    await applyImport(() => "replace");
  } catch (e) {
    error.value = describe(e);
  }
}

async function importKeepAll(): Promise<void> {
  error.value = "";
  try {
    await applyImport(() => "keep");
  } catch (e) {
    error.value = describe(e);
  }
}

async function importPerEntry(): Promise<void> {
  error.value = "";
  try {
    await applyImport((conflict) => decisions[conflict.nameKey] ?? "replace");
  } catch (e) {
    error.value = describe(e);
  }
}

function setDecision(key: string, policy: MergePolicy): void {
  decisions[key] = policy;
}
</script>

<template>
  <div class="tokens-transfer">
    <p class="muted small">{{ t("tokens.transfer.intro", { min: TRANSFER_MIN_PASSWORD }) }}</p>

    <form class="tokens-transfer__part" @submit.prevent="runExport">
      <h4>{{ t("tokens.transfer.export") }}</h4>
      <input
        v-model="exportPassword"
        type="password"
        autocomplete="new-password"
        :placeholder="t('tokens.transfer.password')"
        :aria-label="t('tokens.transfer.password')"
      />
      <input
        v-model="exportPassword2"
        type="password"
        autocomplete="new-password"
        :placeholder="t('tokens.transfer.passwordRepeat')"
        :aria-label="t('tokens.transfer.passwordRepeat')"
      />
      <button type="submit" class="primary" :disabled="exporting || !exportPassword">
        {{ t("tokens.transfer.export") }}
      </button>
    </form>

    <form class="tokens-transfer__part" @submit.prevent="runImport">
      <h4>{{ t("tokens.transfer.import") }}</h4>
      <label class="tokens-transfer__file">
        <input type="file" accept="application/json,.json" @change="pickFile" />
        {{ importName || t("tokens.transfer.pick") }}
      </label>
      <template v-if="importName">
        <input
          v-model="importPassword"
          type="password"
          autocomplete="off"
          :placeholder="t('tokens.transfer.password')"
          :aria-label="t('tokens.transfer.password')"
        />
        <button type="submit" class="primary" :disabled="importing || !importText || !importPassword">
          {{ t("tokens.transfer.import") }}
        </button>
      </template>
    </form>

  <div v-if="pending && conflicts.length > 0" class="tokens-conflict" role="group">
    <p class="tokens-conflict__text">
      {{ t("tokens.transfer.conflicts", { count: conflicts.length }) }}
    </p>
    <div class="tokens-actions">
      <button type="button" class="primary" @click="importReplaceAll">
        {{ t("tokens.transfer.replaceAll") }}
      </button>
      <button type="button" @click="importKeepAll">{{ t("tokens.transfer.keepAll") }}</button>
      <button type="button" @click="perEntry = !perEntry">
        {{ t("tokens.transfer.perEntry") }}
      </button>
    </div>
    <ul v-if="perEntry" class="tokens-conflict__list">
      <li v-for="conflict in conflicts" :key="conflict.nameKey">
        <span class="tokens-conflict__name">⟦{{ conflict.name }}⟧</span>
        <span class="tokens-conflict__choices">
          <label>
            <input
              type="radio"
              :name="`m-${conflict.nameKey}`"
              :checked="decisions[conflict.nameKey] !== 'keep'"
              @change="setDecision(conflict.nameKey, 'replace')"
            />
            {{ t("tokens.transfer.replaceOne") }}
          </label>
          <label>
            <input
              type="radio"
              :name="`m-${conflict.nameKey}`"
              :checked="decisions[conflict.nameKey] === 'keep'"
              @change="setDecision(conflict.nameKey, 'keep')"
            />
            {{ t("tokens.transfer.keepOne") }}
          </label>
        </span>
      </li>
    </ul>
    <div v-if="perEntry" class="tokens-actions">
      <button type="button" class="primary" @click="importPerEntry">
        {{ t("tokens.transfer.apply") }}
      </button>
    </div>
  </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ok" role="status">{{ notice }}</p>
  </div>
</template>

<style scoped>
.tokens-transfer {
  display: grid;
  gap: 16px;
}

.tokens-transfer p,
.tokens-transfer h4 {
  margin: 0;
}

.tokens-transfer h4 {
  font-size: 0.9rem;
}

.tokens-transfer__part {
  display: grid;
  gap: 8px;
  max-width: 420px;
}

.tokens-transfer button,
.tokens-transfer__file {
  min-height: 44px;
}

.tokens-transfer__file {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 6px 12px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  color: var(--text);
  overflow-wrap: anywhere;
  cursor: pointer;
}

/* Поле файла прозрачное поверх подписи: нажатие и фокус остаются родными. */
.tokens-transfer__file input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.tokens-transfer__file:focus-within {
  border-color: var(--accent);
}

.tokens-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tokens-conflict {
  margin: 14px 0;
  padding: 12px;
  border: 1px solid var(--warn, #b98216);
  border-radius: 12px;
  display: grid;
  gap: 10px;
}

.tokens-conflict__text {
  margin: 0;
  font-size: 0.88rem;
}

.tokens-conflict__list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 8px;
}

.tokens-conflict__list li {
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
}

.tokens-conflict__choices {
  display: flex;
  gap: 14px;
  font-size: 0.84rem;
}

.tokens-conflict__choices label {
  display: flex;
  gap: 5px;
  align-items: center;
}
</style>
