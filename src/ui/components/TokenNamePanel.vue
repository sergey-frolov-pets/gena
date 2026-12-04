<script setup lang="ts">
/**
 * Постоянная оболочка панели имени токена над композером.
 *
 * В token-mode всегда в DOM. Высота оболочки фиксирована под четыре ряда
 * (значение → форма → две полоски чипов), поэтому появление чипов и кнопок
 * не двигает ленту. Содержимое — только при active; пустая оболочка
 * показывает легенду цветов подсветки. Действия уходят событиями наружу.
 */
import { useLocale } from "@/i18n";
import {
  TOKEN_NAME_PANEL_GAP_PX,
  TOKEN_NAME_PANEL_HEIGHT_PX,
  TOKEN_NAME_PANEL_PAD_Y_PX,
  TOKEN_NAME_PANEL_ROW_PX,
} from "./token-name-panel";

const props = defineProps<{
  /** Есть активный фрагмент — показываем контролы внутри оболочки. */
  active: boolean;
  /** Найденный фрагмент целиком (видимое значение, не скобки токена). */
  value: string;
  /** Черновик / предложенное имя. */
  name: string;
  /** Чипы первой строки: модель + базы имён. */
  row1: readonly string[];
  /** Чипы второй строки: токены диалога. */
  row2: readonly string[];
  /** Подсказки при печати имени (справочник + диалог). */
  hints?: readonly string[];
  /** Фрагмент уже в игноре — вместо «Игнорировать» показываем «Вернуть». */
  ignored?: boolean;
  /** Выделен уже стоящий токен — показываем снятие токенизации. */
  tokenized?: boolean;
  /** Точных вхождений значения в черновике — для «Скрыть все N». */
  matchCount?: number;
}>();

const emit = defineEmits<{
  "update:name": [name: string];
  confirm: [name: string, scope: "one" | "all"];
  ignore: [];
  restore: [];
  untokenize: [];
  close: [];
}>();

const { t } = useLocale();

/** Кнопки не отбирают фокус у поля ввода — иначе на телефоне прыгает клавиатура. */
function keepFocus(event: PointerEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button")) event.preventDefault();
}

function onNameInput(event: Event): void {
  emit("update:name", (event.target as HTMLInputElement).value);
}

function submit(scope: "one" | "all" = "one"): void {
  const text = props.name.trim();
  if (!text) return;
  emit("confirm", text, scope);
}

function pickChip(chip: string): void {
  emit("update:name", chip);
  // Чип — сразу все вхождения, если их несколько.
  emit("confirm", chip, (props.matchCount ?? 0) > 1 ? "all" : "one");
}
</script>

<template>
  <div
    class="token-name-panel"
    :class="{ 'is-active': props.active }"
    :style="{
      height: `${TOKEN_NAME_PANEL_HEIGHT_PX}px`,
      '--tnp-row': `${TOKEN_NAME_PANEL_ROW_PX}px`,
      '--tnp-gap': `${TOKEN_NAME_PANEL_GAP_PX}px`,
      '--tnp-pad-y': `${TOKEN_NAME_PANEL_PAD_Y_PX / 2}px`,
    }"
    role="group"
    :aria-label="t('chat.privacy.tokenName')"
    @pointerdown="keepFocus"
  >
    <!-- Ряд 1: найденное значение (или заголовок легенды). Отдельно от имени — не наезжает. -->
    <div class="token-name-panel__row is-value">
      <template v-if="props.active">
        <span v-if="props.value" class="token-name-panel__value" :title="props.value">
          {{ props.value }}
        </span>
        <span
          v-else-if="props.tokenized && props.name"
          class="token-name-panel__token-label"
        >
          ⟦{{ props.name }}⟧
        </span>
      </template>
      <template v-else>
        <p class="token-name-panel__legend-title">{{ t("chat.privacy.legendTitle") }}</p>
      </template>
    </div>

    <!-- Ряд 2: поле имени + действия / легенда-чипы. -->
    <div
      class="token-name-panel__row is-actions"
      :class="{ 'is-legend': !props.active }"
    >
      <template v-if="props.active">
        <template v-if="props.tokenized">
          <span v-if="props.name && props.value" class="token-name-panel__token-label">
            ⟦{{ props.name }}⟧
          </span>
          <button
            type="button"
            class="token-name-panel__chip is-name"
            @click="emit('untokenize')"
          >
            {{ t("chat.tokens.untokenize") }}
          </button>
        </template>
        <form v-else class="token-name-panel__form" @submit.prevent="submit('one')">
          <div class="token-name-panel__name-wrap">
            <input
              type="text"
              class="token-name-panel__input"
              :value="props.name"
              :placeholder="t('chat.privacy.tokenName')"
              :aria-label="t('chat.privacy.tokenName')"
              :aria-autocomplete="'list'"
              :aria-expanded="(props.hints?.length ?? 0) > 0"
              enterkeyhint="done"
              autocomplete="off"
              @input="onNameInput"
            />
            <ul
              v-if="props.hints && props.hints.length > 0"
              class="token-name-panel__hints"
              role="listbox"
              :aria-label="t('chat.privacy.tokenName')"
            >
              <li v-for="hint in props.hints" :key="hint" role="option">
                <button type="button" class="token-name-panel__hint" @click="pickChip(hint)">
                  {{ hint }}
                </button>
              </li>
            </ul>
          </div>
          <button type="submit" class="token-name-panel__chip is-name">
            {{ t("chat.privacy.hide") }}
          </button>
          <button
            v-if="(props.matchCount ?? 0) > 1"
            type="button"
            class="token-name-panel__chip is-name"
            @click="submit('all')"
          >
            {{ t("chat.privacy.hideAllCount", { count: props.matchCount ?? 0 }) }}
          </button>
        </form>
        <button
          v-if="!props.tokenized && !props.ignored"
          type="button"
          class="token-name-panel__chip is-quiet"
          @click="emit('ignore')"
        >
          {{ t("chat.privacy.ignore") }}
        </button>
        <button
          v-else-if="!props.tokenized"
          type="button"
          class="token-name-panel__chip is-quiet"
          @click="emit('restore')"
        >
          {{ t("chat.privacy.unignore") }}
        </button>
        <button
          type="button"
          class="token-name-panel__close"
          :title="t('chat.close')"
          :aria-label="t('chat.close')"
          @click="emit('close')"
        >
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </template>
      <template v-else>
        <span class="token-name-panel__swatch is-candidate">{{ t("chat.privacy.legendCandidate") }}</span>
        <span class="token-name-panel__swatch is-ignored">{{ t("chat.privacy.legendIgnored") }}</span>
        <span class="token-name-panel__swatch is-token">{{ t("chat.privacy.legendToken") }}</span>
        <span class="token-name-panel__swatch is-shared">{{ t("chat.privacy.legendShared") }}</span>
      </template>
    </div>

    <div
      class="token-name-panel__strip"
      :class="{
        'is-empty': props.active ? props.tokenized || props.row1.length === 0 : true,
      }"
      :aria-hidden="!props.active || props.tokenized || props.row1.length === 0"
    >
      <template v-if="props.active && !props.tokenized">
        <button
          v-for="chip in props.row1"
          :key="`r1:${chip}`"
          type="button"
          class="token-name-panel__chip"
          :title="t('chat.privacy.hide')"
          @click="pickChip(chip)"
        >
          {{ chip }}
        </button>
      </template>
    </div>

    <div
      class="token-name-panel__strip"
      :class="{
        'is-empty': !props.active || props.tokenized || props.row2.length === 0,
      }"
      :aria-hidden="!props.active || props.tokenized || props.row2.length === 0"
    >
      <template v-if="props.active && !props.tokenized">
        <button
          v-for="chip in props.row2"
          :key="`r2:${chip}`"
          type="button"
          class="token-name-panel__chip is-dialog"
          :title="t('chat.privacy.hide')"
          @click="pickChip(chip)"
        >
          {{ chip }}
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.token-name-panel {
  /* Четыре ряда фиксированной высоты: значение + форма + две полоски чипов. */
  display: grid;
  grid-template-rows: var(--tnp-row) var(--tnp-row) var(--tnp-row) var(--tnp-row);
  align-content: start;
  gap: var(--tnp-gap);
  box-sizing: border-box;
  /* height — инлайн из TOKEN_NAME_PANEL_HEIGHT_PX */
  max-width: 100%;
  margin: 0 0 6px;
  padding: var(--tnp-pad-y) 6px var(--tnp-pad-y) 8px;
  border: 1px solid rgba(59, 130, 246, 0.45);
  border-radius: 10px;
  background: rgba(59, 130, 246, 0.1);
  overflow: hidden;
}

.token-name-panel.is-active {
  overflow: visible;
}

.token-name-panel:not(.is-active) {
  border-color: color-mix(in srgb, var(--border) 80%, transparent);
  background: color-mix(in srgb, var(--panel-2) 70%, transparent);
}

.token-name-panel__row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: var(--tnp-row);
  height: var(--tnp-row);
}

.token-name-panel__row.is-value {
  /* Значение на всю ширину ряда — не делит место с полем имени. */
  padding-inline: 2px;
}

.token-name-panel__row.is-legend {
  gap: 5px;
  overflow: hidden;
}

.token-name-panel__legend-title {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}

.token-name-panel__value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}

.token-name-panel__token-label {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--muted);
}

.token-name-panel__form {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.token-name-panel__name-wrap {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
}

.token-name-panel__input {
  width: 100%;
  box-sizing: border-box;
  height: var(--tnp-row);
  min-height: var(--tnp-row);
  padding: 0 7px;
  border: 1px solid var(--accent);
  border-radius: 7px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  line-height: calc(var(--tnp-row) - 2px);
}

.token-name-panel__hints {
  position: absolute;
  z-index: 5;
  left: 0;
  right: 0;
  top: calc(100% + 2px);
  margin: 0;
  padding: 3px;
  list-style: none;
  max-height: 140px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18);
}

.token-name-panel__hint {
  display: block;
  width: 100%;
  min-height: 26px;
  padding: 3px 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.token-name-panel__hint:hover,
.token-name-panel__hint:focus-visible {
  background: rgba(59, 130, 246, 0.14);
  color: var(--accent);
}

.token-name-panel__input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.token-name-panel__strip {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: var(--tnp-row);
  height: var(--tnp-row);
  overflow-x: auto;
  scrollbar-width: none;
  mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent 100%);
}

.token-name-panel__strip.is-empty {
  mask-image: none;
  pointer-events: none;
}

.token-name-panel__strip::-webkit-scrollbar {
  display: none;
}

.token-name-panel__swatch {
  flex: 1 1 0;
  min-width: 0;
  box-sizing: border-box;
  height: 22px;
  padding: 0 6px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  text-overflow: ellipsis;
  text-align: center;
  color: var(--text);
}

.token-name-panel__swatch.is-candidate {
  background: var(--token-candidate);
}

.token-name-panel__swatch.is-ignored {
  background: var(--token-ignored);
}

.token-name-panel__swatch.is-token {
  background: var(--token-mark);
}

.token-name-panel__swatch.is-shared {
  background: var(--token-shared);
}

.token-name-panel__chip {
  flex: 0 0 auto;
  box-sizing: border-box;
  height: var(--tnp-row);
  min-height: var(--tnp-row);
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.token-name-panel__chip.is-name {
  border-color: rgba(59, 130, 246, 0.55);
  background: rgba(59, 130, 246, 0.16);
}

.token-name-panel__chip.is-quiet {
  color: var(--muted);
}

.token-name-panel__chip.is-dialog {
  border-style: dotted;
  color: var(--muted);
}

.token-name-panel__chip:hover,
.token-name-panel__chip:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.token-name-panel__close {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: var(--tnp-row);
  height: var(--tnp-row);
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.token-name-panel__close:hover,
.token-name-panel__close:focus-visible {
  color: var(--text);
}
</style>
