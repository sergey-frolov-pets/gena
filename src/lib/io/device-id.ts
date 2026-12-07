/**
 * Идентификатор устройства для серверных запросов.
 *
 * Сервер различает устройства по заголовку X-Gena-Device: он попадает в лог
 * вместе с методом и путём, поэтому по журналу видно, с какого устройства
 * пришёл запрос (телефон, ноутбук), без отдельного логина на каждое.
 *
 * Сам id живёт в `lib/device.ts` — тот же, что у push-подписок: иначе браузер
 * выглядел бы для сервера двумя разными устройствами.
 */

import { ensureDeviceId } from "@/lib/io/device";

export const DEVICE_HEADER = "X-Gena-Device";

/** Id устройства: стабилен на одном браузере, в приватном режиме — до перезагрузки. */
export function deviceId(): string {
  return ensureDeviceId();
}

/** Проставляет X-Gena-Device, если вызывающий не задал свой. */
export function withDeviceHeader(headers: Headers): Headers {
  if (!headers.has(DEVICE_HEADER)) headers.set(DEVICE_HEADER, deviceId());
  return headers;
}
