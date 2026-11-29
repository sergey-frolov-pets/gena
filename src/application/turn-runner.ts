/**
 * Раздатчик очереди по диалогам.
 *
 * Владелец один: очередь, отметки «отправка началась», потолок одновременных
 * ходов и разбор «чей ход сейчас можно взять». Вью только рисует и вызывает
 * `pumpQueue()`, а правила планирования живут здесь и проверяются тестами без
 * Vue-компонента.
 *
 * Чистые правила (`isBusySession`, `liveSessionCount`, `pickRunnable`) раньше
 * лежали в `lib/turn-queue.ts`; теперь у них один дом — этот модуль.
 */

import { ref, type Ref } from "vue";

/** Минимум, который нужен от реплики очереди для планирования. */
export interface QueueEntry {
  id: string;
  sessionId?: string;
}

/** Диалог занят: идёт ход или отправка уже началась. */
export function isBusySession(
  turns: Record<string, unknown>,
  dispatching: Iterable<string>,
  sessionId: string | null | undefined,
): boolean {
  if (!sessionId) return false;
  if (turns[sessionId] !== undefined) return true;
  for (const id of dispatching) if (id === sessionId) return true;
  return false;
}

export interface PickOptions {
  /** Диалог занят — его реплики не берём. */
  isBusy: (sessionId: string | undefined) => boolean;
  /** Сколько ходов уже идёт. */
  live: number;
  /** Потолок одновременных ходов. */
  limit: number;
  /** Диалог, который сейчас не трогаем (например, только что упавший). */
  skipSessionId?: string;
}

/**
 * Первая реплика очереди, которую можно отправить прямо сейчас.
 * `undefined` — все либо ждут свой диалог, либо упёрлись в потолок.
 */
export function pickRunnable<T extends QueueEntry>(
  queue: readonly T[],
  options: PickOptions,
): T | undefined {
  if (options.live >= options.limit) return undefined;
  return queue.find(
    (item) => item.sessionId !== options.skipSessionId && !options.isBusy(item.sessionId),
  );
}

export interface TurnRunnerDeps<T extends QueueEntry> {
  /** Отправить реплику в её диалог. `false` — не ушло (нет ключа, лимит). */
  dispatch: (item: T, sessionId?: string) => Promise<boolean>;
  /** Идёт ли ход в диалоге (без учёта «отправка началась»). */
  hasTurn: (sessionId: string) => boolean;
  /** Диалоги с открытым ходом (без учёта «отправка началась»). */
  openTurnIds: () => Iterable<string>;
  /** Существует ли ещё диалог: реплику удалённого не переносим в чужой. */
  sessionExists: (sessionId: string) => boolean;
  /** Ошибка отправки (показать в интерфейсе). */
  onError: (error: unknown) => void;
  /** Реплика осталась без диалога — он удалён. */
  onMissingSession: () => void;
  /** Потолок одновременных ходов. */
  limit?: number;
}

export interface TurnRunner<T extends QueueEntry> {
  queue: Ref<T[]>;
  /** Потолок одновременных ходов. */
  limit: number;
  /** Диалоги, где отправка началась, а ход ещё не открыт. */
  dispatching: Ref<string[]>;
  /** Ход идёт или вот-вот начнётся. */
  isBusy: (sessionId: string | null | undefined) => boolean;
  /** Сколько диалогов работает прямо сейчас, вместе с начатой отправкой. */
  live: () => number;
  /** Отметка «отправка началась» для диалога. */
  markDispatching: (sessionId: string, on: boolean) => void;
  /** Взять реплику из очереди и отправить её. */
  start: (item: T) => void;
  /** Раздать очередь: по одной реплике на свободный диалог, не больше потолка. */
  pump: (skipSessionId?: string) => Promise<void>;
  /** Поставить реплику в очередь. */
  push: (...items: T[]) => void;
  /** Убрать реплики по признаку. */
  drop: (predicate: (item: T) => boolean) => void;
  /**
   * Догон незавершённого хода: только если диалог свободен и догон ещё
   * не идёт. `false` — уже занято, второй раз не лезем.
   */
  withResume: (sessionId: string, task: () => Promise<void>) => Promise<boolean>;
}

/** Очередь по диалогам с потолком одновременных ходов. */
export function createTurnRunner<T extends QueueEntry>(
  deps: TurnRunnerDeps<T>,
): TurnRunner<T> {
  const limit = deps.limit ?? 3;
  const queue = ref<T[]>([]) as Ref<T[]>;
  const dispatching = ref<string[]>([]);
  /** Диалоги, где сейчас догоняется незавершённый ход. */
  const resuming = new Set<string>();

  function markDispatching(sessionId: string, on: boolean): void {
    const has = dispatching.value.includes(sessionId);
    if (on && !has) dispatching.value = [...dispatching.value, sessionId];
    if (!on && has) dispatching.value = dispatching.value.filter((id) => id !== sessionId);
  }

  function isBusy(sessionId: string | null | undefined): boolean {
    if (!sessionId) return false;
    if (deps.hasTurn(sessionId)) return true;
    return dispatching.value.includes(sessionId);
  }

  function live(): number {
    const ids = new Set<string>(deps.openTurnIds());
    for (const id of dispatching.value) ids.add(id);
    return ids.size;
  }

  /**
   * Вернуть неотправленную реплику на её место: очередь не должна
   * переставлять реплики пользователя.
   */
  function requeue(item: T, order?: Map<string, number>): void {
    const mine = order?.get(item.id) ?? Number.NEGATIVE_INFINITY;
    const list = queue.value.slice();
    let at = 0;
    while (at < list.length && (order?.get(list[at].id) ?? Number.POSITIVE_INFINITY) <= mine) {
      at += 1;
    }
    list.splice(at, 0, item);
    queue.value = list;
  }

  function start(item: T, order?: Map<string, number>): void {
    const key = item.sessionId ?? "";
    if (key) markDispatching(key, true);
    let sent = false;
    void deps
      .dispatch(item, item.sessionId)
      .then((ok) => {
        sent = ok;
        // Не ушло (нет ключа, лимит) — возвращаем на место, чтобы не потерять.
        if (!ok) requeue(item, order);
      })
      .catch((error) => {
        deps.onError(error);
        // Реплика не ушла и упала — возвращаем, чтобы не потерять.
        requeue(item, order);
      })
      .finally(() => {
        if (key) markDispatching(key, false);
        // Упавшую реплику сразу не переспрашиваем: следующий проход иначе
        // вернёт её же и получится бесконечный круг.
        if (sent) void pump();
      });
  }

  async function withResume(sessionId: string, task: () => Promise<void>): Promise<boolean> {
    if (isBusy(sessionId) || resuming.has(sessionId)) return false;
    resuming.add(sessionId);
    try {
      await task();
    } finally {
      resuming.delete(sessionId);
    }
    return true;
  }

  async function pump(skipSessionId?: string): Promise<void> {
    // Порядок реплик на входе прохода: по нему неотправленные возвращаются на место.
    const order = new Map(queue.value.map((item, index) => [item.id, index]));
    for (;;) {
      const item = pickRunnable(queue.value, {
        isBusy,
        live: live(),
        limit,
        skipSessionId,
      });
      if (!item) return;
      // Диалог удалили, пока реплика ждала: в другой её не переносим.
      if (item.sessionId && !deps.sessionExists(item.sessionId)) {
        queue.value = queue.value.filter((q) => q.id !== item.id);
        deps.onMissingSession();
        continue;
      }
      queue.value = queue.value.filter((q) => q.id !== item.id);
      start(item, order);
    }
  }

  return {
    queue,
    limit,
    dispatching,
    isBusy,
    live,
    markDispatching,
    start: (item: T) => start(item),
    pump,
    push: (...items: T[]) => {
      queue.value = [...queue.value, ...items];
    },
    drop: (predicate: (item: T) => boolean) => {
      queue.value = queue.value.filter((item) => !predicate(item));
    },
    withResume,
  };
}
