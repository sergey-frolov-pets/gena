/**
 * Намерение нового чата: название и защита выбираются в форме создания,
 * а запись диалога появляется только с первой репликой.
 */

import { ref } from "vue";

/** Название из формы «Новый чат». Пусто — заголовок возьмётся из первой реплики. */
export const pendingCreateTitle = ref("");
/** Защищённый чат выбран при создании. После записи снять защиту нельзя. */
export const pendingCreateProtected = ref(false);

export function setCreateIntent(title: string, protectedChat: boolean): void {
  pendingCreateTitle.value = title.trim();
  pendingCreateProtected.value = protectedChat;
}

export function consumeCreateIntent(): { title: string; protectedChat: boolean } {
  const title = pendingCreateTitle.value;
  const protectedChat = pendingCreateProtected.value;
  pendingCreateTitle.value = "";
  pendingCreateProtected.value = false;
  return { title, protectedChat };
}
