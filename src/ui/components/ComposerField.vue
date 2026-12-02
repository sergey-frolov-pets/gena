<script setup lang="ts">
import { computed, ref } from "vue";
import type { HighlightSegment } from "@/lib/tokens/highlight";

/** Подпись над кандидатом ПД: имя токена и точка в поле. */
export interface CandidateBadge {
  left: number;
  top: number;
  text: string;
  below: boolean;
}

const props = defineProps<{
  /** Видимый текст поля (значения или токены — решает родитель). */
  modelValue: string;
  disabled?: boolean;
  placeholder?: string;
  /** Режим токенов: под текстом лежит подложка подсветки. */
  tokenMode?: boolean;
  parts?: HighlightSegment[];
  scroll?: { left: number; top: number };
  gutter?: number;
  /** Подписи кандидатов автоподсветки: рисуются поверх поля. */
  labels?: CandidateBadge[];
}>();

const emit = defineEmits<{
  "update:modelValue": [string];
  input: [Event];
  keydown: [KeyboardEvent];
  pointerdown: [PointerEvent];
  select: [Event];
  pointerup: [PointerEvent | TouchEvent];
  keyup: [KeyboardEvent];
  mouseup: [MouseEvent];
  focus: [FocusEvent];
  paste: [ClipboardEvent];
  scroll: [Event];
  "label-click": [number];
}>();

const el = ref<HTMLTextAreaElement | null>(null);

defineExpose({ el });

/** Подложка едет за прокруткой поля: свой скролл ей не нужен. */
const innerStyle = computed(() => ({
  transform: `translate(${-(props.scroll?.left ?? 0)}px, ${-(props.scroll?.top ?? 0)}px)`,
  paddingRight: props.gutter ? `${props.gutter}px` : undefined,
}));

function onInput(event: Event): void {
  emit("update:modelValue", (event.target as HTMLTextAreaElement).value);
  emit("input", event);
}
</script>

<template>
  <div class="chat-panel__field">
    <div v-if="tokenMode" class="chat-panel__marks" aria-hidden="true">
      <div class="chat-panel__marks-inner" :style="innerStyle">
        <span
          v-for="(part, i) in parts ?? []"
          :key="i"
          :class="{
            'is-token': part.token,
            'is-offer': part.offer,
            'is-candidate': part.candidate,
            'is-auto': part.auto,
          }"
          >{{ part.text }}</span
        >
      </div>
    </div>
    <div v-if="tokenMode && (props.labels?.length ?? 0) > 0" class="chat-panel__badges">
      <button
        v-for="(label, i) in props.labels"
        :key="i"
        type="button"
        class="chat-panel__badge"
        :class="{ 'is-below': label.below }"
        :style="{ left: `${label.left}px`, top: `${label.top}px` }"
        :aria-label="label.text"
        @click.stop="emit('label-click', i)"
        @pointerdown.stop
      >
        ⟦{{ label.text }}⟧
      </button>
    </div>
    <textarea
      ref="el"
      class="chat-panel__input"
      rows="1"
      enterkeyhint="enter"
      :value="modelValue"
      :placeholder="placeholder"
      :aria-label="placeholder"
      :disabled="disabled"
      @input="onInput"
      @keydown="emit('keydown', $event)"
      @pointerdown="emit('pointerdown', $event)"
      @select="emit('select', $event)"
      @pointerup="emit('pointerup', $event)"
      @touchend="emit('pointerup', $event)"
      @keyup="emit('keyup', $event)"
      @mouseup="emit('mouseup', $event)"
      @focus="emit('focus', $event)"
      @paste="emit('paste', $event)"
      @scroll="emit('scroll', $event)"
    />
  </div>
</template>

<style scoped>
.chat-panel__field {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  /* Высота — по полю, иначе подложка выше текста и подсветка съезжает. */
  align-self: flex-start;
  min-width: 0;
}

/* Подложка поля: тот же шрифт и переносы, что у textarea, но текст прозрачный —
   видно только фон под ⟦токенами⟧. Лежит под полем, тапы не перехватывает.
   Переносы задаются здесь, а не наследуются: у .chat-panel__field по умолчанию
   white-space: normal, и подсветка ломалась бы по словам, а поле — по символам;
   отсюда и наползание строк друг на друга по высоте. */
.chat-panel__marks {
  position: absolute;
  inset: 0;
  z-index: 0;
  padding: 6px 0;
  overflow: hidden;
  color: transparent;
  font-size: 0.9rem;
  line-height: 1.4;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
  pointer-events: none;
  user-select: none;
}

/* Внутренний слой едет за прокруткой поля: он и есть «страница» текста. */
.chat-panel__marks-inner {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__marks .is-token {
  border-radius: 3px;
  background: var(--token-mark);
}

/* Ещё не заменённая форма справочника: другой цвет, тап решает судьбу. */
.chat-panel__marks .is-offer {
  border-radius: 3px;
  background: var(--token-offer);
}

/* Токен поставило автоскрытие, а не человек. */
.chat-panel__marks .is-token.is-auto {
  background: var(--token-auto);
}

/* Находка щита ПД: пока не скрыта, стоит в тексте открытым значением. */
.chat-panel__marks .is-candidate {
  border-radius: 3px;
  background: var(--token-candidate);
}

/* Подписи кандидатов: поверх поля, но тапы ловят только сами плашки —
   иначе они перекрывали бы набор текста. */
.chat-panel__badges {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

.chat-panel__badge {
  position: absolute;
  padding: 0 4px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 18%, var(--panel));
  color: var(--accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.62rem;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  transform: translateY(-2px);
}

.chat-panel__badge.is-below {
  transform: translateY(1px);
}

.chat-panel__input {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  align-self: center;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  user-select: text;
  -webkit-user-select: text;
  /* Высоту считает autoGrow() по замеру строк; field-sizing: content
     конфликтует с ним и даёт мерцание на границе строк. */
  padding: 6px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font-size: 0.9rem;
  line-height: 1.4;
  resize: none;
  overflow-y: auto;
  scrollbar-gutter: stable;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.chat-panel__input:focus {
  outline: none;
}

/* Подсказка мельче текста, но строка та же: иначе глифы сидят выше середины поля. */
.chat-panel__input::placeholder {
  font-size: 0.72rem;
  line-height: calc(0.9rem * 1.4);
  letter-spacing: -0.02em;
  white-space: nowrap;
  text-overflow: ellipsis;
}

@media (max-width: 720px) {
  .chat-panel__marks,
  .chat-panel__input {
    font-size: 1rem;
  }
  .chat-panel__input::placeholder {
    font-size: 0.84rem;
    line-height: 1.4;
  }
}
</style>
