/**
 * Настройка «повторно подтверждать отправку открытых ПД».
 *
 * При отправке с open-находками можно выбрать «отправить как есть».
 * Если настройка включена (по умолчанию), после этого шага ещё один confirm.
 */

import { ref } from "vue";

const STORAGE_KEY = "gena.privacy.confirmPlainSend";

function read(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return true;
    return raw !== "0";
  } catch {
    return true;
  }
}

/** Реактивный флаг: меняется в «Подключениях», читается при send. */
export const confirmPlainSend = ref<boolean>(read());

export function setConfirmPlainSend(value: boolean): void {
  confirmPlainSend.value = value === true;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, value ? "1" : "0");
  } catch {
    // localStorage недоступен — флаг живёт только в памяти сессии экрана.
  }
}
