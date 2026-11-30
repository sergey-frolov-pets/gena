/**
 * Идентификатор устройства для серверных запросов.
 *
 * Сервер различает устройства по заголовку X-Gena-Device: он попадает в лог
 * вместе с методом и путём, поэтому по журналу видно, с какого устройства
 * пришёл запрос (телефон, ноутбук), без отдельного логина на каждое.
 *
 * Значение стабильно на одном браузере: лежит в localStorage. Приватный режим
 * или запрет хранилища — id живёт до закрытия вкладки, запросы всё равно уходят.
 */

export const DEVICE_HEADER = "X-Gena-Device";

const STORAGE_KEY = "gena-device-id";

let cached = "";

function readStored(): string {
  try {
    return (globalThis.localStorage?.getItem(STORAGE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

function store(id: string): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, id);
  } catch {
    // Приватный режим: id остаётся в памяти до закрытия вкладки.
  }
}

function generate(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return "dev-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Id устройства: из хранилища, иначе новый (и сразу сохранён). */
export function deviceId(): string {
  if (cached) return cached;
  const stored = readStored();
  if (stored) {
    cached = stored;
    return cached;
  }
  cached = generate();
  store(cached);
  return cached;
}

/** Проставляет X-Gena-Device, если вызывающий не задал свой. */
export function withDeviceHeader(headers: Headers): Headers {
  if (!headers.has(DEVICE_HEADER)) headers.set(DEVICE_HEADER, deviceId());
  return headers;
}
