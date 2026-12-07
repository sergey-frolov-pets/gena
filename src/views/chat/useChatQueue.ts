/**
 * Жизнь очереди реплик в IndexedDB: когда читать, когда писать, что выбросить.
 *
 * Сама очередь живёт в `application/turn-runner` (у каждой сессии своя пачка),
 * а здесь — её сохранение между перезагрузками: подъём при старте, запись с
 * паузой, чистка реплик удалённых диалогов и запуск раздачи, когда всё готово.
 *
 * Раньше это лежало в ChatView рядом с отправкой: три watcher'а, флаг
 * `sessionsReady` и четыре функции. Связи с `dispatch` у них нет — только
 * с очередью, списком диалогов и `runner.pump`.
 */
import { ref, watch, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { type QueueSource, type RestoredQueue } from "@/domain/queue";
import { listQueued, replaceQueued } from "@/storage/queue";
import { createQueueStore } from "@/application/queue-store";
import type { Session } from "@/storage/types";

export interface ChatQueueDeps<T extends QueueSource> {
  /** Очередь реплик в памяти — та же, что у `turn-runner`. */
  queue: Ref<T[]>;
  /** Все диалоги: по ним проверяем, живы ли адресаты очереди. */
  sessions: Ref<Session[]>;
  /** Диалоги прочитаны с диска — до этого судить о живости нельзя. */
  sessionsLoaded: Ref<boolean>;
  /** Раздать очередь по диалогам (`runner.pump`). */
  pump: (skipSessionId?: string) => void | Promise<void>;
  /** Как восстановленная запись становится репликой в памяти. */
  adapt: (item: RestoredQueue) => T;
  /** Строка предупреждения: «картинки не сохранились». */
  notice: Ref<string>;
  t: TranslateFn;
}

export function useChatQueue<T extends QueueSource>(deps: ChatQueueDeps<T>) {
  const { queue, sessions, sessionsLoaded, pump, adapt, notice, t } = deps;

  /** Сессии прочитаны — можно проверять, живы ли диалоги из очереди. */
  const sessionsReady = ref(false);

  /** Сохранение очереди: пауза, «записать сейчас», подъём при старте. */
  const queueStore = createQueueStore<T>({
    load: () => listQueued(),
    save: (items) => replaceQueued(items),
    adapt,
    items: () => queue.value,
    delayMs: 150,
  });

  /** Записать очередь немедленно — перед закрытием вкладки. */
  function flushQueue(): void {
    queueStore.flush();
  }

  function drainRestored(): void {
    if (!queueStore.loaded.value || !sessionsReady.value) return;
    if (queue.value.length > 0) void pump();
  }

  /** Поднять очередь из IndexedDB: текст, документы и порядок реплик. */
  async function restoreQueue(): Promise<void> {
    const { items, lostImages, skipped } = await queueStore.restore();
    if (items.length > 0) {
      queue.value = [...items, ...queue.value];
      if (lostImages > 0) notice.value = t("chat.queue.imagesLost");
    }
    // Битые записи или потерянные картинки — привести стор в порядок
    // (после того как восстановленное легло в очередь, иначе запись его сотрёт).
    if (skipped > 0 || lostImages > 0) queueStore.scheduleSave();
    drainRestored();
  }

  /** Диалог реплики удалён — в другой её не переносим. */
  function pruneQueue(): void {
    if (sessions.value.length === 0) return;
    const alive = new Set(sessions.value.map((session) => session.id));
    const kept = queue.value.filter((item) => !item.sessionId || alive.has(item.sessionId));
    if (kept.length !== queue.value.length) queue.value = kept;
  }

  watch(queue, () => queueStore.scheduleSave(), { deep: true });
  watch(() => sessions.value.length, pruneQueue);
  watch(
    sessionsLoaded,
    (loaded) => {
      if (!loaded) return;
      sessionsReady.value = true;
      pruneQueue();
      drainRestored();
    },
    { immediate: true },
  );

  return { sessionsReady, restoreQueue, flushQueue, pruneQueue };
}
