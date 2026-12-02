<script setup lang="ts">
/**
 * Строка инструментов над лентой: проект, новый диалог, история, защищённый
 * режим, «Сохранить в md», озвучка и скорость речи.
 *
 * Компонент не знает ни о сессиях, ни о справочнике токенов: состояние приходит
 * пропсами, действия уходят событиями. Единственная «своя» вещь — меню «Сохранить
 * в md»: его элемент нужен вызывающему коду, чтобы подвинуть меню внутрь экрана,
 * поэтому он отдаётся наружу через `defineExpose`.
 */
import { ref } from "vue";
import { useLocale } from "@/i18n";
import ProjectSwitcher from "@/components/ProjectSwitcher.vue";
import { SPEECH_RATES } from "@/lib/speech";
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
  toggleAutoSpeak: [];
  rateChange: [event: Event];
  showTitle: [title: string];
  selectProject: [id: string | null];
  allProjects: [];
  createProject: [];
  editProject: [];
  /** Новый диалог на сервере: проект (если выбран) и сам сервер. */
  server: [payload: { serverId: string; projectId: string | null }];
}>();

const { t } = useLocale();

/** Меню «Сохранить в md»: нужно вызывающему, чтобы сдвинуть его внутрь экрана. */
const menuEl = ref<HTMLElement | null>(null);

defineExpose({ menuEl });
</script>

<template>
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
      @all="emit('allProjects')"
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
  <!-- Кнопки действий — своей полоской над лентой, как было до 0.2.175: в шапке
       приложения живёт только проект, а инструменты не сжимают заголовок. -->
  <Teleport to="#chat-tools-slot" defer>
    <div class="chat-tools">
    <button
      type="button"
      class="chat-panel__tool"
      data-tool="new"
      v-tip="t('chat.newDialog')"
      :aria-label="t('chat.newDialog')"
      :disabled="agentsCount === 0"
      @click="emit('newSession')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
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
      :class="{ 'is-on': tokenMode, 'is-server': privacyModelOn }"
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
    </button>
    <div class="chat-panel__md-pick" data-md-trigger>
      <button
        type="button"
        class="chat-panel__tool"
        :class="{ 'is-on': mdMenuOpen }"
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
      :class="{ 'is-on': speakingChat }"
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
    </button>
    <button
      v-if="speechAvailable"
      type="button"
      class="chat-panel__tool"
      :class="{ 'is-on': autoSpeak }"
      data-tool="autospeak"
      v-tip="t('chat.autoSpeak')"
      :aria-label="t('chat.autoSpeak')"
      :aria-pressed="autoSpeak"
      @click="emit('toggleAutoSpeak')"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4z" />
        <path d="M16 9a4 4 0 0 1 0 6" />
        <path d="M19 6a8 8 0 0 1 0 12" />
      </svg>
    </button>
    <select
      v-if="speechAvailable"
      class="chat-panel__rate"
      :value="speechRate"
      v-tip="t('chat.speechRate')"
      :aria-label="t('chat.speechRate')"
      @change="emit('rateChange', $event)"
    >
      <option v-for="rate in SPEECH_RATES" :key="rate" :value="rate">{{ rate }}×</option>
    </select>
    </div>
  </Teleport>
</template>

<style scoped src="../styles/chat/toolbar.css"></style>
