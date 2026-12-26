<script setup lang="ts">
/**
 * Справочник масок: сначала список с поиском, правка — в отдельном окне,
 * редкие настройки (основы имён, словарь, перенос) свёрнуты под списком.
 *
 * Значения закрыты точками, пока человек сам их не откроет.
 */
import { computed, onMounted, ref } from "vue";
import { useLocale } from "@/i18n";
import {
  loadTokens,
  tokenEntries,
  tokenIsCommon,
  tokensBroken,
  tokensLoaded,
  type TokenEntry,
} from "@/lib/tokens/registry";
import {
  downloadMorph,
  loadMorph,
  morphProgress,
  morphStats,
  morphStatus,
  removeMorphDictionary,
} from "@/lib/tokens/morph/service";
import { loadNameBases, saveNameBases } from "@/domain/token/name-bases";
import { listSessions } from "@/storage/db";
import { describeTokenError } from "./tokens/describe-error";
import { filterMasks, type MaskScope } from "./tokens/filter-masks";
import TokenEditSheet from "./tokens/TokenEditSheet.vue";
import TokenTransferPanel from "./tokens/TokenTransferPanel.vue";

const { t, locale } = useLocale();

const error = ref("");
const notice = ref("");
const query = ref("");
const scope = ref<MaskScope>("all");
const revealed = ref<Set<string>>(new Set());
const savedId = ref("");
/** Открытое окно: новая маска, правка записи или ничего. */
const editing = ref<null | { entry?: TokenEntry }>(null);
const sessionTitles = ref<Map<string, string>>(new Map());

const nameBasesText = ref(loadNameBases().join("\n"));
const nameBasesCount = ref(loadNameBases().length);
const basesSaved = ref(false);

const scopes = computed(() => [
  { id: "all" as const, label: t("tokens.filterAll"), count: tokenEntries.value.length },
  {
    id: "shared" as const,
    label: t("tokens.sheet.tabShared"),
    count: tokenEntries.value.filter(tokenIsCommon).length,
  },
  {
    id: "chat" as const,
    label: t("tokens.filterChat"),
    count: tokenEntries.value.filter((entry) => !tokenIsCommon(entry)).length,
  },
]);

const rows = computed(() =>
  filterMasks(tokenEntries.value, query.value, scope.value, locale.value),
);

const allRevealed = computed(
  () => rows.value.length > 0 && rows.value.every((entry) => revealed.value.has(entry.id)),
);

onMounted(async () => {
  void loadMorph();
  void listSessions()
    .then((list) => {
      sessionTitles.value = new Map(list.map((session) => [session.id, session.title]));
    })
    .catch(() => undefined);
  try {
    await loadTokens();
  } catch (e) {
    error.value = describeTokenError(e, t);
  }
});

function toggleReveal(id: string): void {
  const next = new Set(revealed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  revealed.value = next;
}

function toggleRevealAll(): void {
  const next = new Set(revealed.value);
  const hide = allRevealed.value;
  for (const entry of rows.value) {
    if (hide) next.delete(entry.id);
    else next.add(entry.id);
  }
  revealed.value = next;
}

/** Где маска работает: везде или в одном чате. */
function placeOf(entry: TokenEntry): string {
  if (tokenIsCommon(entry)) return t("tokens.everywhere");
  const title = entry.sessionId ? sessionTitles.value.get(entry.sessionId)?.trim() : "";
  return title ? t("tokens.inChat", { title }) : t("tokens.oneChat");
}

function openEditor(entry?: TokenEntry): void {
  error.value = "";
  notice.value = "";
  editing.value = { entry };
}

function onSaved(id: string): void {
  editing.value = null;
  savedId.value = id;
  notice.value = t("tokens.saved");
  // Сохранённая запись не должна пропасть за старым поиском или фильтром.
  if (!rows.value.some((entry) => entry.id === id)) {
    query.value = "";
    scope.value = "all";
  }
}

function onDeleted(): void {
  editing.value = null;
  notice.value = t("tokens.deleted");
}

function saveBases(): void {
  const stored = saveNameBases(nameBasesText.value.split(/\n/));
  nameBasesText.value = stored.join("\n");
  nameBasesCount.value = stored.length;
  basesSaved.value = true;
}

const morphState = computed(() => {
  if (morphStatus.value === "loading") return `${Math.round(morphProgress.value * 100)}%`;
  return t(morphStatus.value === "ready" ? "tokens.dict.on" : "tokens.dict.off");
});

function formatMorphSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return t("tokens.dict.kb", { value: Math.round(bytes / 1024) });
  return t("tokens.dict.mb", { value: (bytes / 1024 / 1024).toFixed(1) });
}

function formatLemmas(count: number): string {
  try {
    return new Intl.NumberFormat(locale.value).format(count);
  } catch {
    return String(count);
  }
}
</script>

<template>
  <section class="masks">
    <header class="masks__head">
      <h2>{{ t("app.nav.tokens") }}</h2>
      <button type="button" class="primary masks__add" @click="openEditor()">
        + {{ t("tokens.add") }}
      </button>
    </header>
    <p class="muted masks__lead">{{ t("tokens.lead") }}</p>

    <p v-if="tokensBroken > 0" class="masks__warn" role="alert">
      {{ t("tokens.error.broken", { count: tokensBroken }) }}
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="ok" role="status">{{ notice }}</p>

    <p v-if="tokensLoaded && tokenEntries.length === 0" class="masks__empty">
      {{ t("tokens.emptyMasks") }}
    </p>
    <template v-else-if="tokenEntries.length > 0">
      <input
        v-model="query"
        type="search"
        class="masks__search"
        :placeholder="t('tokens.searchMasks')"
        :aria-label="t('tokens.searchMasks')"
      />
      <div class="masks__bar">
        <button
          v-for="item in scopes"
          :key="item.id"
          type="button"
          class="masks__chip"
          :class="{ 'is-on': scope === item.id }"
          :aria-pressed="scope === item.id"
          @click="scope = item.id"
        >
          {{ item.label }} <span class="masks__num">{{ item.count }}</span>
        </button>
        <button
          v-if="rows.length > 0"
          type="button"
          class="masks__all"
          @click="toggleRevealAll"
        >
          {{ t(allRevealed ? "tokens.hideAll" : "tokens.showAll") }}
        </button>
      </div>

      <p v-if="rows.length === 0" class="masks__empty">{{ t("tokens.sheet.noMatch") }}</p>
      <ul v-else class="masks__list">
        <li
          v-for="entry in rows"
          :key="entry.id"
          class="masks__row"
          :class="{ 'is-saved': entry.id === savedId }"
        >
          <button
            type="button"
            class="masks__open"
            :aria-label="`${t('tokens.edit')}: ${entry.name}`"
            @click="openEditor(entry)"
          >
            <span class="masks__name">{{ entry.name }}</span>
            <span class="masks__value">
              <template v-if="revealed.has(entry.id)">
                {{ [entry.value, ...(entry.variants ?? [])].join(" · ") }}
              </template>
              <template v-else>••••••••</template>
            </span>
            <span class="masks__meta">
              {{ placeOf(entry) }}<template v-if="entry.note"> · {{ entry.note }}</template
              ><template v-if="entry.variants?.length">
                · {{ t("tokens.moreForms", { count: entry.variants.length }) }}</template
              ><template v-if="entry.caseSensitive"> · {{ t("tokens.caseSensitive") }}</template>
            </span>
          </button>
          <button
            type="button"
            class="masks__eye"
            :aria-pressed="revealed.has(entry.id)"
            :aria-label="`${t(revealed.has(entry.id) ? 'tokens.hide' : 'tokens.reveal')}: ${entry.name}`"
            @click="toggleReveal(entry.id)"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
              <path v-if="revealed.has(entry.id)" d="M4 20L20 4" />
            </svg>
          </button>
        </li>
      </ul>
    </template>

    <h3 class="masks__settings">{{ t("tokens.settings") }}</h3>
    <div class="masks__panels">
      <details>
        <summary>
          <span>{{ t("tokens.nameBases") }}</span>
          <span class="masks__state">{{ nameBasesCount }}</span>
        </summary>
        <div class="masks__panel">
          <p class="muted small">{{ t("tokens.nameBasesHint") }}</p>
          <textarea
            v-model="nameBasesText"
            rows="9"
            :aria-label="t('tokens.nameBases')"
            @input="basesSaved = false"
          />
          <button type="button" class="primary" @click="saveBases">{{ t("tokens.save") }}</button>
          <p v-if="basesSaved" class="ok" role="status">{{ t("tokens.nameBasesSaved") }}</p>
        </div>
      </details>

      <details>
        <summary>
          <span>{{ t("tokens.dict.title") }}</span>
          <span class="masks__state">{{ morphState }}</span>
        </summary>
        <div class="masks__panel">
          <p class="muted small">{{ t("tokens.dict.intro") }} {{ t("tokens.dict.priority") }}</p>
          <p v-if="morphStatus === 'ready'" class="small">
            {{
              t("tokens.dict.ready", {
                lemmas: formatLemmas(morphStats?.lemmas ?? 0),
                size: formatMorphSize(morphStats?.bytes ?? 0),
              })
            }}
          </p>
          <progress v-else-if="morphStatus === 'loading'" :value="morphProgress" max="1" />
          <p v-else-if="morphStatus === 'error'" class="error" role="alert">
            {{ t("tokens.dict.error") }}
          </p>
          <button
            v-if="morphStatus !== 'ready'"
            type="button"
            class="primary"
            :disabled="morphStatus === 'loading'"
            @click="downloadMorph()"
          >
            {{ t("tokens.dict.download") }}
          </button>
          <div v-else class="masks__pair">
            <button type="button" @click="downloadMorph()">{{ t("tokens.dict.update") }}</button>
            <button type="button" class="danger" @click="removeMorphDictionary()">
              {{ t("tokens.dict.remove") }}
            </button>
          </div>
        </div>
      </details>

      <details>
        <summary>
          <span>{{ t("tokens.transfer.title") }}</span>
        </summary>
        <div class="masks__panel">
          <TokenTransferPanel />
        </div>
      </details>
    </div>

    <TokenEditSheet
      v-if="editing"
      :entry="editing.entry"
      @close="editing = null"
      @saved="onSaved"
      @deleted="onDeleted"
    />
  </section>
</template>

<style scoped>
.masks {
  max-width: 720px;
  margin: 0 auto;
}

.masks__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.masks__head h2 {
  flex: 1 1 auto;
  margin: 0;
  font-size: 1.3rem;
}

.masks__add {
  min-height: 44px;
  white-space: nowrap;
}

.masks__lead {
  margin: 6px 0 14px;
  font-size: 0.88rem;
  line-height: 1.4;
}

.masks__warn {
  padding: 10px 12px;
  border: 1px solid var(--warn, #b98216);
  border-radius: 10px;
  font-size: 0.88rem;
}

/* 16px: мельче — и Safari на iPhone увеличит страницу при фокусе. */
.masks__search {
  min-height: 44px;
  font-size: 16px;
}

.masks__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 10px 0;
}

.masks__chip {
  min-height: 36px;
  padding: 4px 12px;
  border-radius: 999px;
  background: transparent;
  font-size: 0.84rem;
}

.masks__chip.is-on {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.masks__num {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.masks__all {
  min-height: 36px;
  margin-inline-start: auto;
  padding: 4px 2px;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 0.84rem;
}

.masks__list {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
}

.masks__row {
  display: flex;
  align-items: stretch;
}

.masks__row + .masks__row {
  border-top: 1px solid var(--border);
}

.masks__row.is-saved {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.masks__open {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  gap: 2px 14px;
  grid-template-columns: minmax(96px, 30%) minmax(0, 1fr);
  padding: 11px 0 11px 14px;
  border: 0;
  border-radius: 0;
  background: none;
  text-align: start;
}

.masks__open:hover {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.masks__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.masks__value {
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.masks__meta {
  grid-column: 1 / -1;
  color: var(--muted);
  font-size: 0.8rem;
  overflow-wrap: anywhere;
}

.masks__eye {
  flex: 0 0 48px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
}

.masks__eye[aria-pressed="true"] {
  color: var(--accent);
}

.masks__open:focus-visible,
.masks__eye:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.masks__empty {
  padding: 24px 16px;
  border: 1px dashed var(--border);
  border-radius: 12px;
  color: var(--muted);
  text-align: center;
}

.masks__settings {
  margin: 26px 0 8px;
  color: var(--muted);
  font-size: 0.88rem;
  font-weight: 600;
}

.masks__panels {
  border: 1px solid var(--border);
  border-radius: 12px;
}

.masks__panels details + details {
  border-top: 1px solid var(--border);
}

.masks__panels summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 8px 14px;
  cursor: pointer;
  list-style: none;
}

.masks__panels summary::-webkit-details-marker {
  display: none;
}

.masks__panels summary::after {
  content: "";
  width: 7px;
  height: 7px;
  margin: 0 3px 3px;
  border: solid var(--muted);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}

.masks__panels details[open] > summary::after {
  margin: 3px 3px 0;
  transform: rotate(225deg);
}

.masks__panels summary > span:first-child {
  flex: 1 1 auto;
}

.masks__state {
  color: var(--muted);
  font-size: 0.84rem;
}

.masks__panel {
  display: grid;
  gap: 10px;
  justify-items: start;
  padding: 2px 14px 16px;
}

.masks__panel > p {
  margin: 0;
}

.masks__panel > :deep(.tokens-transfer),
.masks__panel > progress {
  width: 100%;
}

.masks__panel button {
  min-height: 44px;
}

.masks__pair {
  display: flex;
  gap: 8px;
}
</style>
