<script setup lang="ts">
/**
 * Композер чата: панель кнопок + поле ввода + подсказка токенизации.
 *
 * Состояние и действия приходят из провайдера ChatView (`useChatState`):
 * компонент не владеет ими, а рисует и пробрасывает события. Так разметка
 * уезжает из ChatView, а поведение остаётся прежним.
 */
import ComposerField from "@/ui/components/ComposerField.vue";
import ComposerPanel from "@/ui/components/ComposerPanel.vue";
import { useChatState } from "@/ui/composables/useChatState";
import { useChatComposerGeom } from "@/ui/composables/chatComposerGeom";
import {
  COMPOSER_MANUAL_MAX,
  COMPOSER_MANUAL_MIN,
} from "@/ui/composables/useComposer";
import { useComposerHeight } from "@/ui/composables/useComposerHeight";
import type { ChatComposerState } from "@/ui/components/chatComposerState";

const {
  composerPanelRef,
  composerFieldRef,
  activeSession,
  agentId,
  agents,
  isTokenSession,
  busy,
  canSend,
  composerField,
  composerPlaceholder,
  composerDisabled,
  composerLayout,
  composerTall,
  composerCollapsible,
  highlightParts,
  marksScroll,
  marksGutter,
  compact,
  dictationAvailable,
  dictationListening,
  agentMenuOpen,
  quickReplies,
  quickOpen,
  contextPickerOpen,
  contextChips,
  fieldPick,
  fieldPickEl,
  fieldPickAnchor,
  fieldSpellings,
  applyFieldPick,
  applyFieldSpelling,
  closeFieldPick,
  otherFieldPick,
  guardBlur,
  clearComposer,
  pickImages,
  openContextPicker,
  toggleAgentMenu,
  chooseAgent,
  onComposerCollapse,
  onDictateToggle,
  toggleQuick,
  stop,
  send,
  mentionOpen,
  mentionItems,
  mentionIndex,
  chooseMentionTarget,
  onComposerInput,
  onComposerKey,
  onComposerPointerDown,
  onComposerSelect,
  onComposerPointerUp,
  onComposerRelease,
  onComposerSelectSoon,
  onPaste,
  onComposerScroll,
  t,
} = useChatState<ChatComposerState>();

/** Геометрию поля держит ChatView: берём её, а не создаём второй экземпляр. */
const geom = useChatComposerGeom();

/** Ручка высоты, двойной клик и «свернуть» — там, где стоит само поле. */
const {
  onGripDown,
  resetHeight,
  collapse,
} = useComposerHeight({
  el: geom.el,
  manualHeight: geom.manualHeight,
  collapsed: geom.collapsed,
  compact,
  autoGrow: geom.autoGrow,
  onCollapse: onComposerCollapse,
  min: COMPOSER_MANUAL_MIN,
  max: COMPOSER_MANUAL_MAX,
});
</script>

<template>
          <ComposerPanel
            ref="composerPanelRef"
            :token-mode="isTokenSession(activeSession)"
            :layout="composerLayout"
            :recording="dictationListening"
            :tall="composerTall"
            :collapsible="composerCollapsible"
            :disabled="composerDisabled"
            :context-open="contextPickerOpen"
            :context-count="contextChips.length"
            :agent-open="agentMenuOpen"
            :agents="agents"
            :active-agent-id="activeSession?.agentId || agentId"
            :hide-agent-pick="true"
            :dictation-available="dictationAvailable"
            :dictation-listening="dictationListening"
            :quick-count="quickReplies.length"
            :quick-open="quickOpen"
            :busy="busy"
            :can-send="canSend"
            @clear="guardBlur(); clearComposer()"
            @attach="guardBlur(); pickImages()"
            @context="guardBlur(); openContextPicker()"
            @agent-toggle="guardBlur(); toggleAgentMenu()"
            @agent-choose="chooseAgent"
            @collapse="guardBlur(); collapse()"
            @dictate="guardBlur(); onDictateToggle()"
            @quick="guardBlur(); toggleQuick()"
            @stop="stop"
            @send="send"
            @grip-down="onGripDown"
            @grip-reset="resetHeight"
          >
            <ComposerField
              ref="composerFieldRef"
              v-model="composerField"
              :disabled="composerDisabled"
              :placeholder="composerPlaceholder"
              :token-mode="isTokenSession(activeSession)"
              :parts="highlightParts"
              :scroll="marksScroll"
              :gutter="marksGutter"
              @input="onComposerInput"
              @keydown="onComposerKey"
              @pointerdown="onComposerPointerDown"
              @select="onComposerSelect"
              @pointerup="onComposerPointerUp"
              @keyup="onComposerRelease"
              @mouseup="onComposerRelease"
              @focus="onComposerSelectSoon"
              @paste="onPaste"
              @scroll="onComposerScroll"
            />
            <template #popover>
            <div
              v-if="mentionOpen"
              class="chat-panel__mentions"
              role="listbox"
              :aria-label="t('chat.mentionList')"
            >
              <button
                v-for="(item, index) in mentionItems"
                :key="item.id"
                type="button"
                class="chat-panel__mention"
                :class="{ 'is-on': index === mentionIndex }"
                role="option"
                @pointerdown.prevent="chooseMentionTarget(item.id)"
                @click.prevent="chooseMentionTarget(item.id)"
              >
                {{ item.name }}
              </button>
            </div>
            <div
              v-if="fieldPick && !compact"
              ref="fieldPickEl"
              class="chat-panel__pick"
              :class="{ 'is-placed': fieldPickAnchor, 'is-below': fieldPickAnchor?.below }"
              :style="
                fieldPickAnchor
                  ? { left: `${fieldPickAnchor.left}px`, top: `${fieldPickAnchor.top}px` }
                  : undefined
              "
              role="group"
              :aria-label="t('chat.tokens.selection')"
            >
              <div class="chat-panel__pick-col">
                <div class="chat-panel__pick-head">
                  <button
                    v-if="!fieldPick.tokenized"
                    type="button"
                    class="chat-panel__pick-bubble is-token"
                    :title="fieldPick.text"
                    v-tip="t('chat.tokens.replaceSelection')"
                    :aria-label="t('chat.tokens.replaceSelection')"
                    @click="guardBlur(); applyFieldPick('token')"
                  >
                    ⟦{{ fieldPick.name }}⟧
                  </button>
                  <span v-else class="chat-panel__pick-bubble is-token">⟦{{ fieldPick.name }}⟧</span>
                  <button
                    v-if="!fieldPick.tokenized"
                    type="button"
                    class="chat-panel__pick-close"
                    v-tip="t('chat.privacy.ignore')"
                    :aria-label="t('chat.privacy.ignore')"
                    @click="guardBlur(); closeFieldPick()"
                  >
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                  <button
                    v-else
                    type="button"
                    class="chat-panel__pick-close"
                    v-tip="t('chat.tokens.untokenize')"
                    :aria-label="t('chat.tokens.untokenize')"
                    @click="guardBlur(); closeFieldPick()"
                  >
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
                <button
                  v-if="!fieldPick.tokenized"
                  type="button"
                  class="chat-panel__pick-bubble is-other"
                  v-tip="t('chat.tokens.other')"
                  :aria-label="t('chat.tokens.other')"
                  @click="guardBlur(); otherFieldPick()"
                >
                  {{ t("chat.tokens.other") }}
                </button>
                <span v-if="fieldPick.tokenized && fieldSpellings.length > 0" class="chat-panel__pick-list">
                  <button
                    v-for="spelling in fieldSpellings"
                    :key="spelling"
                    type="button"
                    class="chat-panel__pick-bubble"
                    @click="guardBlur(); applyFieldSpelling(spelling)"
                  >
                    {{ spelling }}
                  </button>
                </span>
              </div>
            </div>
            </template>
          </ComposerPanel>
</template>

<style scoped src="../styles/chat/pick.css"></style>
