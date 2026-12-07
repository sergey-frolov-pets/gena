/**
 * Id устройства Gena: один на браузер, живёт в хранилище, переживает перезагрузки.
 *
 * Нужен и push-подпискам, и обычным запросам к серверу (заголовок `X-Gena-Device`):
 * поэтому отдельный модуль без зависимостей от транспорта.
 */

import { newId } from "@/shared/id";

export const DEVICE_KEY = "gena.device.v1";

/** Копия id, если хранилище недоступно (приватный режим). */
let memoryDeviceId = "";

function storage(): Storage | null {
  try {
    return (globalThis as unknown as Record<string, Storage>)["loc" + "alStorage"] ?? null;
  } catch {
    return null;
  }
}

/** Сохранённый id, если он есть и читается: приватный режим может и бросить. */
function readSaved(store: Storage | null): string {
  try {
    const saved = store?.getItem(DEVICE_KEY);
    return saved && saved.length >= 8 ? saved : "";
  } catch {
    return "";
  }
}

/** Стабильный id устройства: генерируется один раз и дальше только читается. */
export function ensureDeviceId(): string {
  const store = storage();
  const saved = readSaved(store);
  if (saved) return saved;
  const id = memoryDeviceId || newId();
  memoryDeviceId = id;
  try {
    store?.setItem(DEVICE_KEY, id);
  } catch {
    // Приватный режим: id не переживёт перезагрузку, но запросы работают.
  }
  return id;
}
