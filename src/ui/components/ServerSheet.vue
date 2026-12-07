<script setup lang="ts">
/**
 * Лист «Диалог на сервере»: выбор подключения, кнопка нового диалога и список
 * серверных сессий.
 *
 * Компонент ничего не загружает сам: список, занятость и ошибку даёт вызывающий
 * код, действия уходят событиями. Стили глобальные (`server-sheet.css`) — лист
 * висит поверх панели и должен работать независимо от места в дереве.
 */
import { useLocale } from "@/i18n";
import type { GenaServer } from "@/domain/session";
import type { ServerSession } from "@/lib/server/gena-server";

defineProps<{
  /** Лист открыт: видимость держит вызывающий код, чтобы не терять состояние. */
  open: boolean;
  servers: GenaServer[];
  /** Выбранное подключение в списке. */
  choice: string;
  busy: boolean;
  /** Текст ошибки загрузки списка; пусто — ошибки нет. */
  error: string;
  sessions: ServerSession[];
}>();

const emit = defineEmits<{
  close: [];
  choiceChange: [event: Event];
  newSession: [];
  openSession: [id: string];
}>();

const { t } = useLocale();
</script>

<template>
  <div v-if="open" class="server-sheet" role="dialog" :aria-label="t('chat.serverSession')">
    <button
      type="button"
      class="server-sheet__backdrop"
      :aria-label="t('chat.close')"
      @click="emit('close')"
    />
    <div class="server-sheet__panel">
      <div class="server-sheet__head">
        <strong>{{ t("chat.serverSession") }}</strong>
        <button type="button" class="server-sheet__close" @click="emit('close')">×</button>
      </div>
      <label v-if="servers.length > 1" class="server-sheet__label">
        <span>{{ t("chat.serverSessionPick") }}</span>
        <select :value="choice" @change="emit('choiceChange', $event)">
          <option v-for="item in servers" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </label>
      <button type="button" class="server-sheet__new" :disabled="busy" @click="emit('newSession')">
        ＋ {{ t("chat.serverSessionNew") }}
      </button>
      <p v-if="error" class="error small">{{ error }}</p>
      <p class="server-sheet__label">{{ t("chat.serverSessionList") }}</p>
      <p v-if="busy" class="muted small">{{ t("connections.servers.checking") }}</p>
      <p v-else-if="sessions.length === 0" class="muted small">
        {{ t("chat.serverSessionEmpty") }}
      </p>
      <div v-else class="server-sheet__list">
        <button
          v-for="item in sessions"
          :key="item.id"
          type="button"
          :disabled="busy"
          @click="emit('openSession', item.id)"
        >
          <span>{{ item.title }}</span>
          <small>{{ item.messageCount ?? 0 }} · {{ new Date(item.updatedAt).toLocaleDateString() }}</small>
        </button>
      </div>
    </div>
  </div>
</template>
