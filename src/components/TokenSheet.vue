<script setup lang="ts">
/**
 * Выезжающая таблица соответствий «токен ↔ значение» прямо в чате.
 *
 * Главное — обратимая подмена: в ленте человек видит значения (или токены,
 * если переключил), агенту всегда уходят токены. Правки строки делаются здесь
 * же и сразу попадают в справочник. Отдельная вкладка «Справочник» остаётся
 * для переноса файла и морфологического словаря — это дополнительная функция.
 *
 * Заголовок с «×» не скроллируется: список крутится внизу. Можно отметить
 * несколько строк и удалить / перенести в диалог / в общую коллекцию.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useLocale } from "@/i18n";
import { formatToken } from "@/domain/token/format";
import { setSelectedIds, toggleSelectedId, tokenMoveInput } from "@/lib/tokens/bulk";
import {
  loadTokens,
  removeTokens,
  saveToken,
  saveTokens,
  tokenEntries,
  tokenIsCommon,
  TokenError,
  tokensBroken,
  type TokenEntry,
} from "@/lib/tokens/registry";
import { useViewport } from "@/ui/composables/useViewport";
import ConfirmModal from "@/components/ConfirmModal.vue";

/** Вкладки списка: этот диалог или общая коллекция. */
type SheetTab = "dialog" | "shared";

const props = defineProps<{
  showValues: boolean;
  sessionId?: string | null;
  /** Открытые вкладки устройства — только в них можно перенести. */
  sessions?: readonly { id: string; title: string }[];
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "toggle-values"): void;
  (e: "insert", name: string): void;
  (e: "open-tokens"): void;
  /** Новая запись без диалога: чат привяжет её к «Новому диалогу». */
  (e: "created", entry: TokenEntry): void;
  /** Удалены из справочника — чат снимает `⟦имя⟧` и подсветку. */
  (e: "removed", entries: TokenEntry[]): void;
}>();

const { t } = useLocale();

const editingId = ref<string | null>(null);
const creating = ref(false);
const form = reactive({
  name: "",
  value: "",
  variants: "",
  note: "",
  caseSensitive: false,
  shared: false,
});
const error = ref("");
const notice = ref("");
const revealed = ref<Set<string>>(new Set());
const pendingRemoveIds = ref<string[]>([]);
/** Ожидает подтверждения переноса: общая коллекция или вкладка-диалог. */
const pendingMove = ref<null | { kind: "shared" } | { kind: "session"; sessionId: string; title: string }>(
  null,
);
const query = ref("");
const openMenuId = ref<string | null>(null);
const selectedIds = ref<Set<string>>(new Set());
const moveTargetId = ref("");
const sheetTab = ref<SheetTab>("dialog");

/** Область над клавиатурой: fixed inset:0 на телефоне уезжает под неё. */
const wrapStyle = ref<Record<string, string>>({});

function syncWrapToViewport(): void {
  if (typeof window === "undefined") return;
  const viewport = window.visualViewport;
  const top = Math.round(viewport?.offsetTop ?? 0);
  const height = Math.round(viewport?.height ?? window.innerHeight);
  wrapStyle.value = {
    top: `${top}px`,
    height: `${height}px`,
    bottom: "auto",
  };
}

useViewport({ onSync: syncWrapToViewport });

const editing = computed(() => creating.value || editingId.value !== null);

function belongsToTab(entry: TokenEntry, tab: SheetTab): boolean {
  if (tab === "shared") return tokenIsCommon(entry);
  if (tokenIsCommon(entry)) return false;
  if (entry.sessionId) return entry.sessionId === props.sessionId;
  // Без сессии и не общий — ждёт привязки к текущему диалогу.
  return true;
}

/** Строки вкладки по алфавиту: длинный список иначе не найти глазами. */
const rows = computed(() =>
  tokenEntries.value
    .filter((entry) => belongsToTab(entry, sheetTab.value))
    .sort((a, b) => {
      const left = a.name.toLowerCase();
      const right = b.name.toLowerCase();
      if (left === right) return 0;
      return left < right ? -1 : 1;
    }),
);

const dialogCount = computed(
  () => tokenEntries.value.filter((entry) => belongsToTab(entry, "dialog")).length,
);
const sharedCount = computed(
  () => tokenEntries.value.filter((entry) => belongsToTab(entry, "shared")).length,
);

const visibleRows = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return rows.value;
  return rows.value.filter((entry) => {
    const haystack = [entry.name, entry.value, entry.note ?? "", ...(entry.variants ?? [])]
      .join("\n")
      .toLowerCase();
    return haystack.includes(needle);
  });
});

const selectedCount = computed(() => selectedIds.value.size);

const allVisibleSelected = computed(() => {
  const list = visibleRows.value;
  return list.length > 0 && list.every((entry) => selectedIds.value.has(entry.id));
});

/** Только открытые вкладки; текущий диалог в списке не нужен. */
const sessionOptions = computed(() =>
  (props.sessions ?? [])
    .filter((session) => session.id && session.id !== props.sessionId)
    .map((session) => ({
      id: session.id,
      title: session.title.trim() || t("chat.ctx.untitled"),
    })),
);

const pendingMoveMessage = computed(() => {
  const move = pendingMove.value;
  if (!move) return "";
  const count = selectedIds.value.size;
  if (move.kind === "shared") return t("tokens.sheet.moveSharedQuestion", { count });
  return t("tokens.sheet.moveDialogQuestion", { count, title: move.title });
});

const pendingRemoveName = computed(() => {
  const ids = pendingRemoveIds.value;
  if (ids.length !== 1) return "";
  return tokenEntries.value.find((entry) => entry.id === ids[0])?.name ?? "";
});

const ERROR_KEYS: Record<string, string> = {
  name_required: "tokens.error.name_required",
  name_invalid: "tokens.error.name_invalid",
  name_duplicate: "tokens.error.name_duplicate",
  value_required: "tokens.error.value_required",
  save_failed: "tokens.error.save_failed",
  insecure_context: "tokens.error.insecure_context",
};

function describeTokenError(code: string): string {
  const key = ERROR_KEYS[code];
  return key ? t(key as Parameters<typeof t>[0]) : t("tokens.error.save_failed");
}

function setSheetTab(tab: SheetTab): void {
  if (sheetTab.value === tab) return;
  sheetTab.value = tab;
  selectedIds.value = new Set();
  moveTargetId.value = "";
  openMenuId.value = null;
  if (editing.value) cancelEdit();
}

function startEdit(entry?: TokenEntry): void {
  error.value = "";
  notice.value = "";
  selectedIds.value = new Set();
  if (entry) {
    editingId.value = entry.id;
    creating.value = false;
    form.name = entry.name;
    form.value = entry.value;
    form.variants = (entry.variants ?? []).join("\n");
    form.note = entry.note ?? "";
    form.caseSensitive = entry.caseSensitive === true;
    // «Общий» — только явная галочка записи: запись своего диалога не общая.
    form.shared = entry.shared === true || tokenIsCommon(entry);
  } else {
    editingId.value = null;
    creating.value = true;
    form.name = "";
    form.value = "";
    form.variants = "";
    form.note = "";
    form.caseSensitive = false;
    // Новая запись со вкладки «Общие» сразу общая.
    form.shared = sheetTab.value === "shared";
  }
}

function cancelEdit(): void {
  editingId.value = null;
  creating.value = false;
  form.name = "";
  form.value = "";
  form.variants = "";
  form.note = "";
  form.caseSensitive = false;
  form.shared = false;
  error.value = "";
}

async function save(): Promise<void> {
  error.value = "";
  try {
    // Запись живёт в диалоге: у правки — её диалог, у новой — открытый сейчас.
    // Без диалога (экран «Новый диалог») запись ждёт привязки — её держит чат.
    const owner = editingId.value
      ? tokenEntries.value.find((item) => item.id === editingId.value)?.sessionId || props.sessionId || ""
      : props.sessionId || "";
    const input = {
      name: form.name,
      value: form.value,
      variants: form.variants
        .split("\n")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
      note: form.note,
      caseSensitive: form.caseSensitive,
      ...(form.shared ? { shared: true, sessionId: "" } : owner ? { sessionId: owner, shared: false } : { shared: false }),
      ...(editingId.value ? { id: editingId.value } : {}),
    };
    const saved = await saveToken(input);
    if (!editingId.value) emit("created", saved);
    notice.value = t("tokens.saved");
    cancelEdit();
  } catch (e) {
    error.value = e instanceof TokenError ? describeTokenError(e.code) : t("tokens.error.save_failed");
  }
}

function isRevealed(id: string): boolean {
  return revealed.value.has(id);
}

function toggleReveal(id: string): void {
  const next = new Set(revealed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  revealed.value = next;
}

function askRemove(entry: TokenEntry): void {
  notice.value = "";
  pendingRemoveIds.value = [entry.id];
}

function askRemoveSelected(): void {
  if (selectedIds.value.size === 0) return;
  notice.value = "";
  pendingRemoveIds.value = [...selectedIds.value];
}

async function confirmRemove(): Promise<void> {
  const ids = pendingRemoveIds.value;
  pendingRemoveIds.value = [];
  if (ids.length === 0) return;
  const removed = tokenEntries.value.filter((entry) => ids.includes(entry.id));
  try {
    await removeTokens(ids);
    if (editingId.value && ids.includes(editingId.value)) cancelEdit();
    for (const id of ids) toggleRevealOff(id);
    selectedIds.value = setSelectedIds(selectedIds.value, ids, false);
    notice.value = t("tokens.deleted");
    if (removed.length) emit("removed", removed);
  } catch {
    error.value = t("tokens.error.save_failed");
  }
}

function toggleRevealOff(id: string): void {
  if (!revealed.value.has(id)) return;
  const next = new Set(revealed.value);
  next.delete(id);
  revealed.value = next;
}

/** Скопировать канон токена, чтобы вставить его в чужое поле. */
async function copyToken(name: string): Promise<void> {
  openMenuId.value = null;
  const text = formatToken(name);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  notice.value = t("tokens.sheet.copied");
}

function toggleMenu(id: string): void {
  openMenuId.value = openMenuId.value === id ? null : id;
}

function editEntry(entry: TokenEntry): void {
  openMenuId.value = null;
  startEdit(entry);
}

function removeEntry(entry: TokenEntry): void {
  openMenuId.value = null;
  askRemove(entry);
}

function insertToken(name: string): void {
  emit("insert", name);
  emit("close");
}

function openDictionary(): void {
  emit("open-tokens");
  emit("close");
}

function isSelected(id: string): boolean {
  return selectedIds.value.has(id);
}

function toggleSelect(id: string): void {
  selectedIds.value = toggleSelectedId(selectedIds.value, id);
}

function toggleSelectAllVisible(): void {
  selectedIds.value = setSelectedIds(
    selectedIds.value,
    visibleRows.value.map((entry) => entry.id),
  );
}

function clearSelection(): void {
  selectedIds.value = new Set();
  moveTargetId.value = "";
}

async function moveSelected(target: Parameters<typeof tokenMoveInput>[1]): Promise<void> {
  const ids = [...selectedIds.value];
  if (ids.length === 0) return;
  const entries = tokenEntries.value.filter((entry) => ids.includes(entry.id));
  if (entries.length === 0) return;
  error.value = "";
  try {
    await saveTokens(entries.map((entry) => tokenMoveInput(entry, target)));
    clearSelection();
    notice.value = t("tokens.sheet.moved", { count: entries.length });
  } catch (e) {
    error.value = e instanceof TokenError ? describeTokenError(e.code) : t("tokens.error.save_failed");
  }
}

function askMoveShared(): void {
  if (selectedIds.value.size === 0) return;
  notice.value = "";
  pendingMove.value = { kind: "shared" };
}

function onMoveDialogChange(): void {
  const sessionId = moveTargetId.value.trim();
  if (!sessionId) return;
  const title =
    sessionOptions.value.find((session) => session.id === sessionId)?.title ?? t("chat.ctx.untitled");
  notice.value = "";
  pendingMove.value = { kind: "session", sessionId, title };
}

function cancelPendingMove(): void {
  pendingMove.value = null;
  moveTargetId.value = "";
}

async function confirmPendingMove(): Promise<void> {
  const move = pendingMove.value;
  pendingMove.value = null;
  moveTargetId.value = "";
  if (!move) return;
  if (move.kind === "shared") await moveSelected({ kind: "shared" });
  else await moveSelected({ kind: "session", sessionId: move.sessionId });
}

function onKeydown(event: KeyboardEvent): void {
  if (
    event.key === "Escape" &&
    pendingRemoveIds.value.length === 0 &&
    pendingMove.value === null
  ) {
    event.preventDefault();
    emit("close");
  }
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  syncWrapToViewport();
  void loadTokens().catch(() => undefined);
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div class="token-sheet__wrap" :style="wrapStyle">
    <div class="token-sheet__backdrop" @click="emit('close')" />
    <aside class="token-sheet" role="dialog" aria-modal="true" :aria-label="t('tokens.sheet.title')">
      <div class="token-sheet__top">
        <span class="token-sheet__grab" aria-hidden="true" />

        <header class="token-sheet__head">
          <h2 class="token-sheet__title">{{ t("tokens.sheet.title") }}</h2>
          <button type="button" class="token-sheet__add" @click="startEdit()">
            <span aria-hidden="true">+</span>
            <span class="token-sheet__add-text">{{ t("tokens.sheet.add") }}</span>
          </button>
          <button
            type="button"
            class="token-sheet__icon token-sheet__close"
            :aria-label="t('chat.close')"
            :title="t('chat.close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="token-sheet__tabs" role="tablist" :aria-label="t('tokens.sheet.title')">
          <button
            type="button"
            role="tab"
            class="token-sheet__tab"
            :aria-selected="sheetTab === 'dialog'"
            :class="{ 'is-active': sheetTab === 'dialog' }"
            @click="setSheetTab('dialog')"
          >
            {{ t("tokens.sheet.tabDialog") }}
            <span class="token-sheet__tab-count">{{ dialogCount }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="token-sheet__tab"
            :aria-selected="sheetTab === 'shared'"
            :class="{ 'is-active': sheetTab === 'shared' }"
            @click="setSheetTab('shared')"
          >
            {{ t("tokens.sheet.tabShared") }}
            <span class="token-sheet__tab-count">{{ sharedCount }}</span>
          </button>
        </div>

        <div v-if="!editing && selectedCount > 0" class="token-sheet__bulk" role="toolbar" :aria-label="t('tokens.sheet.bulk')">
          <span class="token-sheet__bulk-count">{{ t("tokens.sheet.selected", { count: selectedCount }) }}</span>
          <button type="button" class="token-sheet__button" @click="clearSelection">
            {{ t("tokens.sheet.clearSelection") }}
          </button>
          <button type="button" class="token-sheet__button is-danger" @click="askRemoveSelected">
            {{ t("tokens.delete") }}
          </button>
          <button
            v-if="sheetTab === 'dialog'"
            type="button"
            class="token-sheet__button"
            @click="askMoveShared"
          >
            {{ t("tokens.sheet.moveShared") }}
          </button>
          <label v-if="sessionOptions.length > 0" class="token-sheet__bulk-move">
            <span class="token-sheet__visually-hidden">{{ t("tokens.sheet.moveDialog") }}</span>
            <select
              v-model="moveTargetId"
              class="token-sheet__select"
              :aria-label="t('tokens.sheet.moveDialog')"
              @change="onMoveDialogChange"
            >
              <option value="">{{ t("tokens.sheet.moveDialogPick") }}</option>
              <option v-for="session in sessionOptions" :key="session.id" :value="session.id">
                {{ session.title }}
              </option>
            </select>
          </label>
        </div>
      </div>

      <div class="token-sheet__scroll">
        <p class="token-sheet__hint">{{ t("tokens.sheet.hint") }}</p>

        <div v-if="!editing" class="token-sheet__bar">
          <button
            type="button"
            class="token-sheet__seg"
            :aria-pressed="!showValues"
            @click="emit('toggle-values')"
          >
            {{ showValues ? t("chat.viewTokens") : t("chat.viewData") }}
          </button>
          <span class="token-sheet__count">{{ t("tokens.sheet.rows", { count: rows.length }) }}</span>
          <label v-if="visibleRows.length > 0" class="token-sheet__select-all">
            <input
              type="checkbox"
              :checked="allVisibleSelected"
              :aria-label="t('tokens.sheet.selectAll')"
              @change="toggleSelectAllVisible"
            />
            <span>{{ t("tokens.sheet.selectAll") }}</span>
          </label>
        </div>

        <input
          v-if="!editing && rows.length > 4"
          v-model="query"
          type="search"
          class="token-sheet__search"
          :placeholder="t('tokens.sheet.search')"
          :aria-label="t('tokens.sheet.search')"
        />

        <p v-if="tokensBroken > 0" class="token-sheet__warn">
          {{ t("tokens.error.broken", { count: tokensBroken }) }}
        </p>
        <p v-if="error && !editing" class="token-sheet__error" role="alert">{{ error }}</p>

        <form v-if="editing" class="token-sheet__form" @submit.prevent="save">
          <label class="token-sheet__field">
            <span>{{ t("tokens.name") }}</span>
            <input v-model="form.name" type="text" :placeholder="t('tokens.namePlaceholder')" />
          </label>
          <label class="token-sheet__field">
            <span>{{ t("tokens.value") }}</span>
            <textarea v-model="form.value" rows="2" :placeholder="t('tokens.valuePlaceholder')" />
          </label>
          <label class="token-sheet__field">
            <span>{{ t("tokens.variants") }}</span>
            <textarea v-model="form.variants" rows="2" :placeholder="t('tokens.variantsHint')" />
          </label>
          <label class="token-sheet__field">
            <span>{{ t("tokens.note") }}</span>
            <input v-model="form.note" type="text" :placeholder="t('tokens.notePlaceholder')" />
          </label>
          <label class="token-sheet__check">
            <input v-model="form.caseSensitive" type="checkbox" />
            <span>{{ t("tokens.caseSensitive") }}</span>
          </label>
          <label class="token-sheet__check">
            <input v-model="form.shared" type="checkbox" />
            <span>{{ t("tokens.shared") }}</span>
          </label>
          <p v-if="error" class="token-sheet__error" role="alert">{{ error }}</p>
          <div class="token-sheet__form-actions">
            <button type="submit" class="token-sheet__button is-primary">{{ t("tokens.save") }}</button>
            <button type="button" class="token-sheet__button" @click="cancelEdit">
              {{ t("tokens.cancel") }}
            </button>
          </div>
        </form>

        <p v-else-if="rows.length === 0" class="token-sheet__empty">{{ t("tokens.sheet.empty") }}</p>
        <p v-else-if="visibleRows.length === 0" class="token-sheet__empty">
          {{ t("tokens.sheet.noMatch") }}
        </p>

        <ul v-else class="token-sheet__list">
          <li
            v-for="entry in visibleRows"
            :key="entry.id"
            class="token-card"
            :class="{
              'is-open': openMenuId === entry.id,
              'is-selected': isSelected(entry.id),
              'is-shared': tokenIsCommon(entry),
            }"
          >
            <label class="token-card__check">
              <input
                type="checkbox"
                :checked="isSelected(entry.id)"
                :aria-label="t('tokens.sheet.select')"
                @change="toggleSelect(entry.id)"
              />
            </label>
            <button
              type="button"
              class="token-card__name"
              :title="t('tokens.sheet.insert')"
              @click="insertToken(entry.name)"
            >
              ⟦{{ entry.name }}⟧
            </button>
            <button
              type="button"
              class="token-card__value"
              :title="isRevealed(entry.id) ? t('tokens.hide') : t('tokens.reveal')"
              @click="toggleReveal(entry.id)"
            >
              {{ isRevealed(entry.id) ? entry.value : "••••••" }}
            </button>
            <button
              type="button"
              class="token-card__kebab"
              :aria-expanded="openMenuId === entry.id"
              :aria-label="t('tokens.sheet.actions')"
              :title="t('tokens.sheet.actions')"
              @click="toggleMenu(entry.id)"
            >
              ⋯
            </button>
            <p v-if="entry.note" class="token-card__note">{{ entry.note }}</p>
            <div v-if="openMenuId === entry.id" class="token-card__actions">
              <button type="button" class="token-card__action" @click="insertToken(entry.name)">
                {{ t("tokens.sheet.insert") }}
              </button>
              <button type="button" class="token-card__action" @click="copyToken(entry.name)">
                {{ t("tokens.sheet.copy") }}
              </button>
              <button type="button" class="token-card__action" @click="editEntry(entry)">
                {{ t("tokens.edit") }}
              </button>
              <button
                type="button"
                class="token-card__action is-danger"
                @click="removeEntry(entry)"
              >
                {{ t("tokens.delete") }}
              </button>
            </div>
          </li>
        </ul>

        <p v-if="notice" class="token-sheet__notice" role="status">{{ notice }}</p>

        <div class="token-sheet__foot">
          <button type="button" class="token-sheet__link" @click="openDictionary">
            {{ t("tokens.sheet.more") }}
          </button>
        </div>
      </div>
    </aside>

    <ConfirmModal
      :open="pendingRemoveIds.length > 0"
      :title="t('tokens.sheet.removeTitle')"
      :message="
        pendingRemoveIds.length === 1
          ? t('tokens.sheet.removeQuestion', { name: pendingRemoveName })
          : t('tokens.sheet.removeManyQuestion', { count: pendingRemoveIds.length })
      "
      :confirm-label="t('tokens.delete')"
      :cancel-label="t('tokens.cancel')"
      @confirm="confirmRemove"
      @cancel="pendingRemoveIds = []"
    />

    <ConfirmModal
      :open="pendingMove !== null"
      :title="t('tokens.sheet.moveTitle')"
      :message="pendingMoveMessage"
      :confirm-label="t('tokens.sheet.moveConfirm')"
      :cancel-label="t('tokens.cancel')"
      :danger="false"
      @confirm="confirmPendingMove"
      @cancel="cancelPendingMove"
    />
  </div>
</template>

<style scoped>
.token-sheet__wrap {
  position: fixed;
  /* top/height задаёт wrapStyle по visualViewport — иначе шторка уезжает
     под клавиатуру на телефоне. inset:0 нельзя: inline top не перебьёт. */
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  justify-content: flex-end;
  align-items: stretch;
}

.token-sheet__backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  animation: token-sheet-fade 160ms ease;
}

.token-sheet {
  position: relative;
  z-index: 1;
  /* grid: шапка auto, список — единственная прокрутка (flex + max-height ломался). */
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  width: min(92vw, 420px);
  height: 100%;
  border-inline-start: 1px solid var(--border);
  background: var(--panel);
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.28);
  overflow: hidden;
  overscroll-behavior: contain;
  animation: token-sheet-in 180ms ease;
}

.token-sheet__top {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 0;
  background: var(--panel);
  border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  position: sticky;
  top: 0;
  z-index: 2;
}

.token-sheet__scroll {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 8px 12px 12px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

/* Ручка нужна только нижней шторке на телефоне. */
.token-sheet__grab {
  display: none;
}

@keyframes token-sheet-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes token-sheet-in {
  from {
    transform: translateX(100%);
  }
  to {
    transform: translateX(0);
  }
}

@keyframes token-sheet-up {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}

.token-sheet__tabs {
  display: flex;
  gap: 4px;
  padding: 0 0 2px;
}

.token-sheet__tab {
  flex: 1 1 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}

.token-sheet__tab:hover,
.token-sheet__tab:focus-visible {
  color: var(--text);
  background: color-mix(in srgb, var(--panel-2) 80%, transparent);
}

.token-sheet__tab.is-active {
  color: var(--text);
  border-color: var(--border);
  background: var(--panel-2);
}

.token-sheet__tab-count {
  min-width: 1.4em;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--border) 55%, transparent);
  color: var(--muted);
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.token-sheet__tab.is-active .token-sheet__tab-count {
  background: color-mix(in srgb, var(--token-shared) 55%, var(--border));
  color: var(--text);
}

.token-sheet__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.token-sheet__title {
  flex: 1 1 auto;
  margin: 0;
  font-size: 0.95rem;
  font-weight: 650;
  color: var(--text);
}

.token-sheet__add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}

.token-sheet__add:hover,
.token-sheet__add:focus-visible {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.token-sheet__bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-bottom: 8px;
}

.token-sheet__bulk-count {
  font-size: 0.76rem;
  color: var(--muted);
  margin-inline-end: 2px;
}

.token-sheet__bulk-move {
  flex: 1 1 140px;
  min-width: 120px;
}

.token-sheet__select {
  width: 100%;
  min-height: 36px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
}

.token-sheet__select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-inline-start: auto;
  font-size: 0.74rem;
  color: var(--muted);
  cursor: pointer;
}

.token-sheet__select-all input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.token-sheet__hint {
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.35;
  color: var(--muted);
}

.token-sheet__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.token-sheet__seg {
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}

.token-sheet__seg[aria-pressed="true"] {
  border-color: var(--accent);
  color: var(--accent);
}

.token-sheet__count {
  font-size: 0.74rem;
  color: var(--muted);
}

.token-sheet__search {
  width: 100%;
  min-height: 38px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 0.82rem;
}

.token-sheet__search:focus {
  outline: none;
  border-color: var(--accent);
}

.token-sheet__warn,
.token-sheet__error {
  margin: 0;
  font-size: 0.76rem;
  color: var(--danger);
}

.token-sheet__notice {
  margin: 0;
  font-size: 0.76rem;
  color: var(--ok);
}

.token-sheet__empty {
  margin: 0;
  font-size: 0.8rem;
  color: var(--muted);
}

.token-sheet__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Строка справочника: чекбокс слева, имя/значение, «⋯» справа. */
.token-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    "check name kebab"
    "check value kebab"
    "note note note"
    "actions actions actions";
  gap: 2px 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--panel-2);
}

.token-card.is-open,
.token-card.is-selected {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}

/* Общая запись: бирюзовый край — тот же тон, что подсветка в поле. */
.token-card.is-shared {
  border-color: color-mix(in srgb, var(--token-shared) 70%, var(--border));
  box-shadow: inset 3px 0 0 var(--token-shared);
}

.token-card__check {
  grid-area: check;
  align-self: center;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  cursor: pointer;
}

.token-card__check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.token-card__name {
  grid-area: name;
  justify-self: start;
  max-width: 100%;
  min-height: 28px;
  padding: 2px 0;
  border: none;
  background: none;
  color: var(--accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86rem;
  font-weight: 600;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.token-card__value {
  grid-area: value;
  justify-self: start;
  max-width: 100%;
  min-height: 22px;
  padding: 0;
  border: none;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 0.78rem;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.token-card__value:hover,
.token-card__name:hover {
  text-decoration: underline;
}

.token-card__note {
  grid-area: note;
  margin: 2px 0 0;
  font-size: 0.72rem;
  color: var(--muted);
}

.token-card__kebab {
  grid-area: kebab;
  align-self: center;
  width: 40px;
  height: 40px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
}

.token-card__kebab:hover,
.token-card__kebab:focus-visible,
.token-card.is-open .token-card__kebab {
  border-color: var(--border);
  color: var(--text);
}

.token-card__actions {
  grid-area: actions;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}

.token-card__action {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  line-height: 1.25;
  text-align: center;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.token-card__action:hover,
.token-card__action:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.token-card__action.is-danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
}

.token-card__action.is-danger:hover,
.token-card__action.is-danger:focus-visible {
  border-color: var(--danger);
  color: var(--danger);
}

.token-sheet__icon {
  padding: 2px 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 0.95rem;
  line-height: 1;
  cursor: pointer;
}

.token-sheet__close {
  width: 38px;
  height: 38px;
  padding: 0;
}

.token-sheet__icon:hover,
.token-sheet__icon:focus-visible {
  border-color: var(--border);
  color: var(--text);
}

.token-sheet__form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border));
  border-radius: 10px;
  background: var(--panel-2);
}

.token-sheet__field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.74rem;
  color: var(--muted);
}

.token-sheet__field input,
.token-sheet__field textarea {
  padding: 5px 7px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.8rem;
  resize: vertical;
}

.token-sheet__field input:focus,
.token-sheet__field textarea:focus {
  outline: none;
  border-color: var(--accent);
}

/* Галочка «учитывать регистр»: свойство записи, а не диалога. */
.token-sheet__check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.74rem;
  color: var(--muted);
  cursor: pointer;
}

.token-sheet__check input {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.token-sheet__form-actions,
.token-sheet__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.token-sheet__button {
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}

.token-sheet__button:hover,
.token-sheet__button:focus-visible {
  border-color: var(--accent);
}

.token-sheet__button.is-primary {
  border-color: var(--accent);
  color: var(--accent);
}

.token-sheet__button.is-danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
}

.token-sheet__link {
  margin-inline-start: auto;
  text-align: right;
  white-space: normal;
  padding: 8px 4px;
  border: none;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 0.74rem;
  text-decoration: underline;
  cursor: pointer;
}

.token-sheet__visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* Телефон: нижняя шторка вместо правой панели, ≤88% высоты. */
@media (max-width: 719px) {
  .token-sheet__wrap {
    justify-content: center;
    align-items: flex-end;
  }

  .token-sheet {
    width: 100%;
    height: auto;
    max-height: 88dvh;
    border-inline-start: none;
    border-top: 1px solid var(--border);
    border-radius: 16px 16px 0 0;
    box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.32);
    animation: token-sheet-up 200ms ease;
  }

  .token-sheet__top {
    padding: 6px 12px 0;
  }

  .token-sheet__scroll {
    padding: 8px 12px calc(10px + env(safe-area-inset-bottom));
  }

  .token-sheet__grab {
    display: block;
    width: 36px;
    height: 4px;
    margin: 2px auto 4px;
    border-radius: 2px;
    background: var(--border);
  }

  .token-sheet__hint {
    display: none;
  }

  .token-sheet__add {
    width: 44px;
    min-height: 44px;
    justify-content: center;
    padding: 0;
    font-size: 1.15rem;
  }

  .token-sheet__add-text {
    display: none;
  }

  .token-sheet__close {
    width: 44px;
    height: 44px;
    font-size: 1.1rem;
  }

  .token-sheet__seg {
    min-height: 44px;
  }

  .token-sheet__select,
  .token-sheet__button {
    min-height: 44px;
  }

  .token-sheet__search {
    min-height: 44px;
    /* 16px — иначе iOS увеличивает страницу при фокусе. */
    font-size: 16px;
  }

  .token-card__check {
    width: 36px;
  }

  .token-card__check input {
    width: 18px;
    height: 18px;
  }

  .token-card__name,
  .token-card__value {
    min-height: 32px;
  }

  .token-card__kebab {
    width: 44px;
    height: 44px;
  }

  .token-card__action {
    min-height: 44px;
  }

  .token-sheet__field input,
  .token-sheet__field textarea {
    font-size: 16px;
    min-height: 44px;
  }

  .token-sheet__button {
    padding: 8px 14px;
  }
}
</style>
