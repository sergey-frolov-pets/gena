/**
 * Диалоги, где агент или модель сейчас отвечает или ждёт очереди.
 *
 * Пишет чат, читает список: ход живёт в ChatView, а значок строки — в оболочке.
 */
import { ref } from "vue";

export const busySessionIds = ref<ReadonlySet<string>>(new Set());

export function publishBusySessions(ids: Iterable<string>): void {
  busySessionIds.value = new Set(ids);
}
