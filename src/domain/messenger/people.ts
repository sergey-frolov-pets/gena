/**
 * Сообщения человека на серверном месте.
 *
 * Локальное место переписку не доставляет. Текст уходит как набран:
 * значения масок сюда не подставляются, модель этим путём не зовётся.
 */

import { LOCAL_PLACE_ID } from "./place";
import { canAddOwnModel } from "./member";
import type { Membership } from "./member";

/** Переписка человека есть только у серверного места. */
export function personDeliveryAvailable(placeId: string | null | undefined): boolean {
  const id = placeId?.trim() ?? "";
  return id !== "" && id !== LOCAL_PLACE_ID;
}

/**
 * Текст сообщения человека.
 * Пустая строка не отправляется. Содержимое не меняется.
 */
export function personMessageBody(text: string): string | null {
  const body = text.trim();
  return body === "" ? null : body;
}

/** Писать в комнату может человек, который в ней состоит. */
export function canWritePersonMessage(
  actor: Pick<Membership, "memberKind" | "status"> | null | undefined,
  member: boolean,
): boolean {
  if (!actor || actor.memberKind !== "person") return false;
  if (actor.status === "owner" || actor.status === "admin") return true;
  return member;
}

/** Свою модель в комнату добавляет владелец, админ или участник с правом. */
export function canAddOwnModelToRoom(
  actor: Pick<Membership, "status" | "canAddOwnModel"> | null | undefined,
): boolean {
  return canAddOwnModel(actor);
}
