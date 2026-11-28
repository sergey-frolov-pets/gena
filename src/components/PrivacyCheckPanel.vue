<script setup lang="ts">
/**
 * Панель щита (M3 → M5).
 *
 * Показывается над полем ввода в защищённом режиме. Сверху — чипы типов
 * (снятый чип значит «этот тип оставить открытым»), под ними — находки
 * поштучно: «Скрыть» скрывает одну, «Не скрывать» убирает её из подсказок
 * до следующего изменения текста (насовсем — M6, через черновик диалога).
 *
 * Ниже — авто-токены диалога с «Вернуть текст»: отмена должна быть в один
 * клик, иначе маскировать страшно.
 */

import { computed, ref, watch } from "vue";

import { useLocale } from "@/i18n";
import type { Finding, FindingType } from "@/lib/privacy/detect";
import { maskPreview, maskValuePreview } from "@/lib/privacy/mask";
import { toggleType, typeChips, visibleFindings } from "@/lib/privacy/panel";
import type { TokenEntry } from "@/lib/tokens/registry";

const props = defineProps<{
  findings: Finding[];
  /** Сколько фрагментов скрыто последним действием; 0 — панель предлагает скрыть. */
  masked: number;
  /** Авто-токены текущего диалога: у каждой записи есть «Вернуть текст». */
  autoTokens?: TokenEntry[];
}>();

const emit = defineEmits<{
  mask: [types: FindingType[]];
  hide: [finding: Finding];
  decline: [finding: Finding];
  "return-token": [id: string];
  /**
   * Включённые типы: по ним ChatView понимает, что закрывать при отправке.
   * `null` — панель закрыта или находок нет, значит действует правило «всё».
   */
  "update:types": [types: FindingType[] | null];
  undo: [];
  dismiss: [];
}>();

const { t } = useLocale();

/** Выключенные типы. Галочки живут, пока набор типов в тексте не сменится. */
const off = ref<Set<FindingType>>(new Set());

const typesKey = computed(() => props.findings.map((item) => item.type).join(","));

watch(
  typesKey,
  () => {
    const present = new Set(props.findings.map((item) => item.type));
    const kept = new Set([...off.value].filter((type) => present.has(type)));
    if (kept.size !== off.value.size) off.value = kept;
  },
  { immediate: true },
);

const chips = computed(() => typeChips(props.findings, off.value));
const rows = computed(() => visibleFindings(props.findings, off.value));
const tokens = computed(() => props.autoTokens ?? []);

const selectedCount = computed(
  () => props.findings.filter((item) => !off.value.has(item.type)).length,
);

/** Снятые чипы — это выбор человека, а не только фильтр списка: при отправке
 *  он тоже действует, иначе «не скрывать суммы» теряло бы смысл. */
watch(
  chips,
  (list) => {
    if (!props.findings.length) {
      emit("update:types", null);
      return;
    }
    emit("update:types", list.filter((chip) => chip.on).map((chip) => chip.type));
  },
  { immediate: true },
);

function label(type: FindingType): string {
  return t(`chat.privacy.type.${type}`);
}

function preview(item: Finding): string {
  return maskPreview(item.type, item.value);
}

function previewValue(value: string): string {
  return maskValuePreview(value);
}

function toggle(type: FindingType): void {
  off.value = toggleType(off.value, type);
}

function applyMask(): void {
  const types = chips.value.filter((chip) => chip.on).map((chip) => chip.type);
  if (!types.length) return;
  emit("mask", types);
}
</script>

<template>
  <div v-if="masked > 0" class="privacy-check privacy-check--done" role="status">
    <svg class="privacy-check__icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
    <span class="privacy-check__text">{{ t("chat.privacy.masked", { n: masked }) }}</span>
    <button type="button" class="privacy-check__link" @click="emit('undo')">
      {{ t("chat.privacy.undo") }}
    </button>
    <button
      type="button"
      class="privacy-check__close"
      :aria-label="t('chat.privacy.later')"
      @click="emit('dismiss')"
    >
      ×
    </button>
    <div v-if="tokens.length" class="privacy-check__section">
      <span class="privacy-check__text">{{ t("chat.privacy.tokens") }}</span>
      <ul class="privacy-check__list">
        <li v-for="token in tokens" :key="token.id" class="privacy-check__row">
          <code class="privacy-check__token">⟦{{ token.name }}⟧</code>
          <code class="privacy-check__value">{{ previewValue(token.value) }}</code>
          <button
            type="button"
            class="privacy-check__row-btn"
            @click="emit('return-token', token.id)"
          >
            {{ t("chat.privacy.returnText") }}
          </button>
        </li>
      </ul>
    </div>
  </div>

  <div
    v-else-if="findings.length"
    class="privacy-check"
    role="region"
    :aria-label="t('chat.privacy.check')"
  >
    <svg class="privacy-check__icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
    <span class="privacy-check__text">{{ t("chat.privacy.found") }}</span>
    <div class="privacy-check__chips">
      <button
        v-for="chip in chips"
        :key="chip.type"
        type="button"
        class="privacy-check__chip"
        :class="{ 'is-off': !chip.on }"
        :aria-pressed="chip.on"
        @click="toggle(chip.type)"
      >
        {{ label(chip.type) }} · {{ chip.count }}
      </button>
    </div>
    <button type="button" class="privacy-check__go" :disabled="!selectedCount" @click="applyMask">
      {{ t("chat.privacy.hideSelected", { n: selectedCount }) }}
    </button>
    <button
      type="button"
      class="privacy-check__close"
      :aria-label="t('chat.privacy.later')"
      @click="emit('dismiss')"
    >
      ×
    </button>

    <ul v-if="rows.length" class="privacy-check__list">
      <li v-for="item in rows" :key="`${item.start}-${item.type}`" class="privacy-check__row">
        <span class="privacy-check__kind">{{ label(item.type) }}</span>
        <code class="privacy-check__value">{{ preview(item) }}</code>
        <button type="button" class="privacy-check__row-btn" @click="emit('hide', item)">
          {{ t("chat.privacy.itemHide") }}
        </button>
        <button
          type="button"
          class="privacy-check__row-btn privacy-check__row-btn--quiet"
          @click="emit('decline', item)"
        >
          {{ t("chat.privacy.itemKeep") }}
        </button>
      </li>
    </ul>

    <div v-if="tokens.length" class="privacy-check__section">
      <span class="privacy-check__text">{{ t("chat.privacy.tokens") }}</span>
      <ul class="privacy-check__list">
        <li v-for="token in tokens" :key="token.id" class="privacy-check__row">
          <code class="privacy-check__token">⟦{{ token.name }}⟧</code>
          <code class="privacy-check__value">{{ previewValue(token.value) }}</code>
          <button
            type="button"
            class="privacy-check__row-btn"
            @click="emit('return-token', token.id)"
          >
            {{ t("chat.privacy.returnText") }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.privacy-check {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel-2);
  color: var(--text);
  font-size: 0.78rem;
  line-height: 1.2;
}

.privacy-check--done {
  color: var(--muted);
}

.privacy-check__icon {
  flex: 0 0 auto;
  color: var(--accent);
}

.privacy-check__text {
  color: var(--muted);
  white-space: nowrap;
}

.privacy-check__chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.privacy-check__chip {
  padding: 2px 8px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}

.privacy-check__chip.is-off {
  border-color: var(--border);
  color: var(--muted);
  text-decoration: line-through;
}

.privacy-check__go {
  margin-left: auto;
  padding: 3px 10px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: var(--accent);
  color: var(--panel);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.privacy-check__go:disabled {
  border-color: var(--border);
  background: transparent;
  color: var(--muted);
  cursor: default;
}

.privacy-check__link {
  padding: 0;
  border: none;
  background: none;
  color: var(--accent);
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.privacy-check__close {
  padding: 0 4px;
  border: none;
  background: none;
  color: var(--muted);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
}

/* Список находок и авто-токенов: своя строка на всю ширину панели. */
.privacy-check__list {
  flex: 1 0 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 40vh;
  overflow-y: auto;
}

.privacy-check__row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
  border-top: 1px solid var(--border);
}

.privacy-check__kind {
  flex: 0 0 auto;
  min-width: 5.5em;
  color: var(--muted);
}

.privacy-check__value,
.privacy-check__token {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 0.95em;
}

.privacy-check__token {
  color: var(--token-auto, var(--accent));
}

.privacy-check__row-btn {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}

.privacy-check__row-btn + .privacy-check__row-btn {
  margin-left: 0;
}

.privacy-check__row-btn--quiet {
  border-color: var(--border);
  color: var(--muted);
}

.privacy-check__section {
  flex: 1 0 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

.privacy-check__chip:focus-visible,
.privacy-check__go:focus-visible,
.privacy-check__link:focus-visible,
.privacy-check__close:focus-visible,
.privacy-check__row-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
