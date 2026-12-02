<script setup lang="ts">
/**
 * Лист «Разметка»: все найденные значения черновика и решение по каждому.
 *
 * Точечное скрытие идёт тапом по слову и здесь не повторяется — лист нужен,
 * чтобы проверить список целиком, поправить игнор и скрыть всё разом.
 * Компонент ничего не считает: кандидаты и действия приходят снаружи.
 */
import { useLocale } from "@/i18n";
import type { Candidate } from "@/domain/privacy/candidates";

const props = defineProps<{
  /** Лист открыт: видимость держит вызывающий код. */
  open: boolean;
  items: Candidate[];
}>();

const emit = defineEmits<{
  close: [];
  hide: [item: Candidate];
  ignore: [item: Candidate];
  restore: [item: Candidate];
  hideAll: [];
  /** «Выделить в поле»: лист закрывается, человек выделяет фрагмент сам. */
  addManual: [];
}>();

const { t } = useLocale();
</script>

<template>
  <div v-if="props.open" class="markup-sheet" role="dialog" :aria-label="t('chat.privacy.markupTitle')">
    <button
      type="button"
      class="markup-sheet__backdrop"
      :aria-label="t('chat.close')"
      @click="emit('close')"
    />
    <div class="markup-sheet__panel">
      <div class="markup-sheet__head">
        <strong>{{ t("chat.privacy.markupTitle") }}</strong>
        <button type="button" class="markup-sheet__close" @click="emit('close')">×</button>
      </div>

      <p v-if="!props.items.length" class="markup-sheet__empty">
        {{ t("chat.privacy.markupEmpty") }}
      </p>
      <p v-else class="markup-sheet__hint">{{ t("chat.privacy.markupHint") }}</p>

      <ul v-if="props.items.length" class="markup-sheet__list">
        <li v-for="item in props.items" :key="item.key" class="markup-sheet__row">
          <div class="markup-sheet__what">
            <span class="markup-sheet__name">{{ item.name }}</span>
            <span class="markup-sheet__value">{{ item.value }}</span>
            <span class="markup-sheet__count">
              {{ t("chat.privacy.matchesCount", { count: item.count }) }}
            </span>
          </div>
          <div class="markup-sheet__actions">
            <button
              v-if="!item.ignored"
              type="button"
              class="markup-sheet__btn"
              @click="emit('hide', item)"
            >
              {{ t("chat.privacy.hide") }}
            </button>
            <button
              v-if="!item.ignored"
              type="button"
              class="markup-sheet__btn is-quiet"
              @click="emit('ignore', item)"
            >
              {{ t("chat.privacy.ignore") }}
            </button>
            <button
              v-else
              type="button"
              class="markup-sheet__btn is-quiet"
              @click="emit('restore', item)"
            >
              {{ t("chat.privacy.unignore") }}
            </button>
          </div>
        </li>
      </ul>

      <div class="markup-sheet__foot">
        <button type="button" class="markup-sheet__btn is-quiet" @click="emit('addManual')">
          {{ t("chat.privacy.addManual") }}
        </button>
        <button
          type="button"
          class="markup-sheet__btn is-primary"
          :disabled="!props.items.length"
          @click="emit('hideAll')"
        >
          {{ t("chat.privacy.hideAll") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.markup-sheet {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0;
}

.markup-sheet__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
}

.markup-sheet__panel {
  position: relative;
  width: min(560px, 100%);
  max-height: min(78dvh, 640px);
  display: flex;
  flex-direction: column;
  padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
  border: 1px solid var(--border);
  border-radius: 16px 16px 0 0;
  background: var(--panel);
  box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.25);
}

.markup-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.markup-sheet__close {
  border: 0;
  background: transparent;
  font-size: 22px;
  line-height: 1;
  color: var(--muted);
  cursor: pointer;
}

.markup-sheet__hint,
.markup-sheet__empty {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--muted);
}

.markup-sheet__list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: auto;
}

.markup-sheet__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}

.markup-sheet__what {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.markup-sheet__name {
  font-size: 13px;
  font-weight: 600;
}

.markup-sheet__value {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.markup-sheet__count {
  font-size: 11px;
  color: var(--muted);
}

.markup-sheet__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
}

.markup-sheet__foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}

.markup-sheet__btn {
  padding: 8px 12px;
  border: 1px solid rgba(59, 130, 246, 0.45);
  border-radius: 9px;
  background: rgba(59, 130, 246, 0.14);
  color: var(--text);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.markup-sheet__btn.is-quiet {
  border-color: var(--border);
  background: transparent;
  color: var(--muted);
}

.markup-sheet__btn.is-primary {
  background: rgba(59, 130, 246, 0.9);
  border-color: transparent;
  color: #fff;
}

.markup-sheet__btn:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
