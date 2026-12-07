/**
 * Жизненный цикл очереди реплик: когда читать, когда писать, как не писать
 * на каждый чих.
 *
 * Раньше это лежало во вью: три флага (`queueLoaded`, таймер, `flushQueue`)
 * и два watcher'а. Правила простые, но их надо было помнить при любой правке
 * очереди. Теперь они здесь, с подменяемым хранилищем и таймерами.
 */

import { ref, type Ref } from "vue";
import { readQueued, toPersisted, type QueueSource, type RestoredQueue } from "@/domain/queue";

export interface QueueRestore<T> {
  items: T[];
  /** Сколько картинок потерялось при сохранении (предупредить пользователя). */
  lostImages: number;
  /** Сколько записей выброшено: битые или отправлять нечего. */
  skipped: number;
}

/** Как реплика ложится в хранилище — тип берём из преобразования, а не дублируем. */
export type PersistedQueueItem = ReturnType<typeof toPersisted>;

export interface QueueStoreDeps<T extends QueueSource> {
  /** Прочитать сохранённую очередь (`listQueued`). */
  load: () => Promise<unknown>;
  /** Перезаписать сохранённую очередь (`replaceQueued`). */
  save: (items: PersistedQueueItem[]) => Promise<void>;
  /** Запись хранилища → реплика в памяти. */
  adapt: (item: RestoredQueue) => T;
  /** Текущая очередь в памяти: на момент записи берём свежий снимок. */
  items: () => readonly T[];
  /** Пауза между правкой очереди и записью, мс. */
  delayMs?: number;
  /** Часы (для тестов). */
  now?: () => number;
}

export interface QueueStore<T> {
  /** Очередь уже поднята из хранилища: до этого сохранять нельзя. */
  loaded: Ref<boolean>;
  /** Поднять очередь; битые записи выброшены, картинки посчитаны. */
  restore: () => Promise<QueueRestore<T>>;
  /** Правка очереди: записать не сразу, а когда пользователь успокоится. */
  scheduleSave: () => void;
  /** Записать немедленно (уходим со страницы). */
  flush: () => void;
  /** Есть ли несохранённая правка. */
  dirty: () => boolean;
}

export function createQueueStore<T extends QueueSource>(deps: QueueStoreDeps<T>): QueueStore<T> {
  const delayMs = deps.delayMs ?? 400;
  const now = deps.now ?? Date.now;
  const loaded = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function saveNow(): Promise<void> {
    try {
      await deps.save(deps.items().map((item) => toPersisted(item, now())));
    } catch {
      // Хранилище недоступно или переполнено — очередь продолжает жить в памяти.
    }
  }

  function scheduleSave(): void {
    if (!loaded.value) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void saveNow();
    }, delayMs);
  }

  function flush(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    void saveNow();
  }

  async function restore(): Promise<QueueRestore<T>> {
    let raw: unknown = [];
    try {
      raw = await deps.load();
    } catch {
      raw = [];
    }
    const { items, lostImages, skipped } = readQueued(raw);
    loaded.value = true;
    // Сами не пишем: в памяти ещё старая очередь, запись стёрла бы
    // восстановленное. Вызывающий сначала кладёт `items` к себе, потом
    // просит `scheduleSave()` — если `skipped > 0` или `lostImages > 0`.
    return { items: items.map(deps.adapt), lostImages, skipped };
  }

  return {
    loaded,
    restore,
    scheduleSave,
    flush,
    dirty: () => timer !== null,
  };
}
