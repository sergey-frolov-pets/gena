<script setup lang="ts">
/**
 * Инструменты чата: чип проекта и полоска кнопок — оба в шапку приложения.
 *
 * Два параллельных Teleport'а (не вложенных): `#topbar-project` и
 * `#topbar-tools`. Кнопки во второй строке шапки на всю ширину — на широком
 * экране их видно сразу, а не в узкой колонке чата. Состояние приходит
 * пропсами, действия уходят событиями. Меню «Сохранить в md» — через
 * `defineExpose` (нужен живой элемент для клампа).
 */
import { ref } from "vue";
import { useLocale } from "@/i18n";
import ProjectSwitcher from "@/components/ProjectSwitcher.vue";
import SpeechRateMenu from "@/components/SpeechRateMenu.vue";
import { SPEECH_RATES } from "@/lib/ui/speech";
import type { Project } from "@/storage/types";

defineProps<{
  /** Открытых вкладок истории: без них заголовок диалога живёт в шапке. */
  tabsCount: number;
  /** Название открытого диалога; пусто — «Новый диалог». */
  title?: string | null;
  projects: Project[];
  activeProjectId: string | null;
  /** Открыт диалог: чип показывает его проект, а не фильтр списка. */
  chatMode?: boolean;
  /** Название открытого диалога — для подсказки в меню. */
  chatTitle?: string;
  /** Подключения Gena: серверный диалог создаётся выбором серверного проекта. */
  servers?: { id: string; name: string }[];
  /** Сервер черновика: «Без проекта» + имя сервера второй строкой. */
  chatServer?: string;
  projectCounts: Record<string, number>;
  looseCount: number;
  /** Агентов нет — создавать диалог не из чего. */
  agentsCount: number;
  guestView: boolean;
  canToggleGuestMode: boolean;
  guestModeBusy: boolean;
  historyOpen: boolean;
  /** Защищённый режим открытого диалога. */
  tokenMode: boolean;
  /** Показывать значения, а не токены. */
  viewValues: boolean;
  privacyModelOn: boolean;
  privacyModelDown: boolean;
  privacyShieldHint: string;
  mdMenuOpen: boolean;
  mdSaved: boolean;
  mdWithThoughts: boolean;
  speechAvailable: boolean;
  /** Озвучивается именно этот диалог. */
  speakingChat: boolean;
  autoSpeak: boolean;
  speechRate: number;
  /** Есть что озвучивать: сообщения в ленте или живой ответ. */
  canSpeak: boolean;
  /** Есть открытый диалог — можно открыть/считать саммари. */
  canSummary?: boolean;
  /** Саммари диалога свежее — кнопка зелёная, клик только открывает. */
  summaryFresh?: boolean;
  /** Быстрый вопрос и чат без проекта прячут чип проекта в шапке. */
  hideProjectChip?: boolean;
  /** Список диалогов открывается поиском на «Последних». */
  hideHistory?: boolean;
  /** Подписи рядом с иконками, чтобы действие было видно без подсказки. */
  showLabels?: boolean;
}>();

const emit = defineEmits<{
  newSession: [];
  toggleGuestMode: [];
  toggleTokenMode: [];
  openDictionary: [];
  "update:historyOpen": [value: boolean];
  "update:viewValues": [value: boolean];
  "update:mdWithThoughts": [value: boolean];
  toggleMdMenu: [];
  saveMarkdown: [withThoughts: boolean];
  speakChat: [];
  toggleAutoSpeak: [value: boolean];
  rateChange: [value: number];
  showTitle: [title: string];
  selectProject: [id: string | null];
  createProject: [];
  editProject: [];
  /** Новый диалог на сервере: проект (если выбран) и сам сервер. */
  server: [payload: { serverId: string; projectId: string | null }];
  /** Саммари открытого диалога: открыть или пересчитать. */
  summary: [];
}>();

const { t } = useLocale();

/** Меню «Сохранить в md»: нужно вызывающему, чтобы сдвинуть его внутрь экрана. */
const menuEl = ref<HTMLElement | null>(null);

defineExpose({ menuEl });
</script>

<template>
  <!-- Чип проекта — первая строка шапки. -->
  <Teleport v-if="!hideProjectChip" to="#topbar-project" defer>
    <div class="chat-panel__toolbar">
      <ProjectSwitcher
        :projects="projects"
        :active-id="activeProjectId"
        :counts="projectCounts"
        :loose-count="looseCount"
        :chat-mode="chatMode"
        :chat-title="chatTitle"
        :servers="servers"
        :chat-server="chatServer"
        @select="(id) => emit('selectProject', id)"
        @server="(payload) => emit('server', payload)"
        @create="emit('createProject')"
        @edit="emit('editProject')"
      />
      <!-- Проекта у диалога нет — карандаш ведёт в создание, а не в правку. -->
      <button
        v-if="!activeProjectId"
        type="button"
        class="chat-panel__project-new"
        v-tip="t('project.editTitle')"
        :aria-label="t('project.editTitle')"
        @click="emit('editProject')"
      >
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 20h4l10-10-4-4L4 16v4z" />
        </svg>
      </button>
    </div>
  </Teleport>
  <!-- Кнопки — вторая строка шапки на всю ширину (параллельный Teleport, не вложенный). -->
  <Teleport to="#topbar-tools" defer>
  <div class="chat-tools">
    <button
      type="button"
      class="chat-panel__tool"
      :class="{ 'is-labeled': showLabels }"
      data-tool="new"
      v-tip="t('chat.newDialog')"
      :aria-label="t('chat.newDialog')"
      :disabled="agentsCount === 0"
      @click="emit('newSession')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      <span v-if="showLabels" class="chat-panel__tool-label">{{ t("chat.toolNew") }}</span>
    </button>
    <button
      v-if="canToggleGuestMode"
      type="button"
      class="chat-panel__tool"
      :class="{ 'is-on': guestView }"
      v-tip="t('access.continuation') + ': ' + (guestView ? t('access.read') : t('access.write'))"
      :aria-label="t('access.continuation')"
      :aria-pressed="guestView"
      :disabled="guestModeBusy"
      @click="emit('toggleGuestMode')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <template v-if="guestView">
          <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
          <circle cx="12" cy="12" r="2.6" />
        </template>
        <path v-else d="M4 20h4L20 8a2.8 2.8 0 0 0-4-4L4 16v4z" />
      </svg>
    </button>
    <button
      v-if="!hideHistory"
      type="button"
      class="chat-panel__tool"
      data-tool="history"
      v-tip="t('chat.dialogs')"
      :aria-label="t('chat.dialogs')"
      :aria-pressed="historyOpen"
      @click="emit('update:historyOpen', !historyOpen)"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 12a9 9 0 1 0 3-6.7" />
        <path d="M3 4v5h5" />
        <path d="M12 8v4l3 2" />
      </svg>
    </button>
    <button
      type="button"
      class="chat-panel__tool"
      data-tool="summary"
      :class="{ 'is-fresh': summaryFresh, 'is-labeled': showLabels }"
      v-tip="summaryFresh ? t('chat.ctx.summaryOpen') : t('chat.ctx.summarize')"
      :aria-label="summaryFresh ? t('chat.ctx.summaryOpen') : t('chat.ctx.summarize')"
      :disabled="!canSummary"
      @click="emit('summary')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8M8 17h6M8 9h2" />
      </svg>
      <span v-if="showLabels" class="chat-panel__tool-label">{{ t("chat.toolSummary") }}</span>
    </button>
    <button
      type="button"
      class="chat-panel__tool"
      v-if="tokenMode"
      data-tool="values"
      v-tip="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
      :aria-label="viewValues ? t('chat.viewTokens') : t('chat.viewData')"
      :aria-pressed="!viewValues"
      @click="emit('update:viewValues', !viewValues)"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
        <circle cx="12" cy="12" r="2.6" />
        <path v-if="viewValues" d="M4 4l16 16" />
      </svg>
    </button>
    <button
      v-if="tokenMode"
      type="button"
      class="chat-panel__tool"
      data-tool="dictionary"
      v-tip="t('chat.tokens.matches')"
      :aria-label="t('chat.tokens.matches')"
      @click="emit('openDictionary')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="M4 9h16M9 9v11" />
      </svg>
    </button>
    <button
      type="button"
      class="chat-panel__tool"
      :class="{ 'is-on': tokenMode, 'is-server': privacyModelOn, 'is-labeled': showLabels }"
      data-tool="shield"
      v-tip="privacyShieldHint"
      :aria-label="privacyShieldHint"
      :aria-pressed="tokenMode"
      @click="emit('toggleTokenMode')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3l7 3v6c0 4.2-2.9 7.4-7 9-4.1-1.6-7-4.8-7-9V6z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
      <span
        v-if="privacyModelOn"
        class="chat-panel__shield-badge"
        :class="{ 'is-down': privacyModelDown }"
        aria-hidden="true"
      >S</span>
      <span v-if="showLabels" class="chat-panel__tool-label">{{ t("chat.toolMasks") }}</span>
    </button>
    <div class="chat-panel__md-pick" data-md-trigger>
      <button
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': mdMenuOpen, 'is-labeled': showLabels }"
        data-tool="markdown"
      v-tip="mdSaved ? t('chat.saveMdDone') : t('chat.saveMd')"
        :aria-label="t('chat.saveMd')"
        :aria-expanded="mdMenuOpen"
        :disabled="!title"
        @click="emit('toggleMdMenu')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 4v10" />
          <path d="M8 10l4 4 4-4" />
          <path d="M5 19h14" />
        </svg>
        <span v-if="showLabels" class="chat-panel__tool-label">{{ t("chat.toolSave") }}</span>
      </button>
      <div
        v-if="mdMenuOpen"
        ref="menuEl"
        class="chat-panel__md-menu"
        role="group"
        :aria-label="t('chat.saveMd')"
      >
        <label class="chat-panel__md-option">
          <input
            type="checkbox"
            class="chat-panel__md-check"
            :checked="mdWithThoughts"
            @change="emit('update:mdWithThoughts', ($event.target as HTMLInputElement).checked)"
          />
          <span>{{ t("chat.saveMdThoughts") }}</span>
        </label>
        <button
          type="button"
          class="chat-panel__md-run"
          @click="emit('saveMarkdown', mdWithThoughts)"
        >
          {{ t("chat.saveMdRun") }}
        </button>
      </div>
    </div>
    <button
      v-if="speechAvailable"
      type="button"
      class="chat-panel__tool"
      :class="{ 'is-on': speakingChat, 'is-labeled': showLabels }"
      data-tool="speak"
      v-tip="speakingChat ? t('chat.stopSpeaking') : t('chat.speakChat')"
      :aria-label="speakingChat ? t('chat.stopSpeaking') : t('chat.speakChat')"
      :aria-pressed="speakingChat"
      :disabled="!canSpeak"
      @click="emit('speakChat')"
    >
      <svg v-if="speakingChat" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <rect x="7" y="7" width="10" height="10" rx="2" />
      </svg>
      <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 10v4" />
        <path d="M8 7v10" />
        <path d="M12 4v16" />
        <path d="M16 8v8" />
        <path d="M20 11v2" />
      </svg>
      <span v-if="showLabels" class="chat-panel__tool-label">{{ t("chat.toolSpeak") }}</span>
    </button>
    <SpeechRateMenu
      v-if="speechAvailable"
      :rate="speechRate"
      :rates="SPEECH_RATES"
      :auto-speak="autoSpeak"
      @update:rate="emit('rateChange', $event)"
      @update:auto-speak="emit('toggleAutoSpeak', $event)"
    />
  </div>
  </Teleport>
</template>

<style scoped src="../styles/chat/toolbar.css"></style>
