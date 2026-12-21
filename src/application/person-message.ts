/**
 * Подготовка сообщения человека к отправке на сервер места.
 *
 * Локальное место отказ получает сразу. Текст уходит как набран и не
 * раскрывает значения масок. Ответ модели — отдельная отправка.
 */

import { personDeliveryAvailable, personMessageBody } from "@/domain/messenger/people";

export type PersonMessageReject = "local" | "empty";

export function preparePersonMessage(
  placeId: string,
  text: string,
): { ok: true; text: string } | { ok: false; reason: PersonMessageReject } {
  if (!personDeliveryAvailable(placeId)) return { ok: false, reason: "local" };
  const body = personMessageBody(text);
  if (body == null) return { ok: false, reason: "empty" };
  return { ok: true, text: body };
}
