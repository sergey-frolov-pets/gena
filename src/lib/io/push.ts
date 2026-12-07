/**
 * Web Push на клиенте: устройство, подписка, отписка, статус.
 *
 * Текст сообщений в push не уходит никогда — сервер присылает тип события и
 * имя диалога/проекта. Здесь только транспорт: ключ сервера, подписка
 * браузера и её регистрация на сервере.
 */

import { normalizeServerUrl } from "@/lib/server/gena-server";
import { DEVICE_KEY, ensureDeviceId } from "@/lib/io/device";

export { DEVICE_KEY, ensureDeviceId };

/** Пути сервера: подписки живут в одном ресурсе, push — отдельная ручка проверки. */
const PATH_KEY = "/api/push/key";
const PATH_SUBS = "/api/push/subscriptions";
const PATH_TEST = "/api/push/test";

/** Сколько ждём сервер на подписке/отписке. */
const REQUEST_TIMEOUT_MS = 10_000;

/** Куда и с каким токеном стучимся. `token` — токен сервера или код доступа гостя. */
export interface PushTarget {
  url: string;
  token: string;
}

export type PushState = "unsupported" | "denied" | "off" | "on";

export class PushError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
    this.name = "PushError";
  }
}

/** Push возможен: есть service worker, PushManager и Notification. */
export function pushSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof PushManager !== "undefined" &&
    typeof Notification !== "undefined"
  );
}

/** Ключ сервера из base64url в байты — в таком виде его ждёт `pushManager.subscribe`. */
export function urlBase64ToBytes(base64: string): Uint8Array {
  const normalized = (base64 ?? "").trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const raw = atob(padded);
  // Отдельный ArrayBuffer: `subscribe` ждёт BufferSource без SharedArrayBuffer.
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function request<T>(target: PushTarget, path: string, init: RequestInit = {}): Promise<T> {
  const base = normalizeServerUrl(target.url);
  if (!base) throw new PushError("адрес сервера не задан");
  const headers = new Headers(init.headers);
  if (target.token) headers.set("Authorization", `Bearer ${target.token}`);
  headers.set("X-Gena-Device", ensureDeviceId());
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers,
      signal: controller?.signal,
    });
  } catch (e) {
    throw new PushError(e instanceof Error ? `сеть: ${e.message}` : "сеть недоступна");
  } finally {
    if (timer !== null) clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = `код ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) detail = payload.error;
    } catch {
      // Тело не JSON — оставляем код.
    }
    throw new PushError(detail, response.status);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new PushError("сервер ответил не JSON");
  }
}

/** Открытый ключ VAPID сервера. */
export async function fetchPushKey(target: PushTarget): Promise<string> {
  const payload = await request<{ publicKey?: string }>(target, PATH_KEY);
  const key = String(payload?.publicKey ?? "").trim();
  if (!key) throw new PushError("сервер не отдал ключ push");
  return key;
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  if (!pushSupported()) throw new PushError("браузер не поддерживает push");
  return navigator.serviceWorker.ready;
}

/** Текущая подписка браузера, если она уже создана. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await readyRegistration();
  return registration.pushManager.getSubscription();
}

/** Состояние для интерфейса: поддерживается ли, разрешено ли, подписан ли браузер. */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const subscription = await currentSubscription();
  return subscription ? "on" : "off";
}

/**
 * Подписка: разрешение спрашиваем только здесь (по кнопке), затем регистрируем
 * подписку на сервере вместе с id устройства.
 */
export async function subscribePush(target: PushTarget, key?: string): Promise<PushSubscription> {
  if (!pushSupported()) throw new PushError("браузер не поддерживает push");
  if (Notification.permission === "default") {
    const granted = await Notification.requestPermission();
    if (granted !== "granted") throw new PushError("разрешение на уведомления не выдано");
  }
  if (Notification.permission !== "granted") throw new PushError("уведомления запрещены в браузере");

  const applicationServerKey = urlBase64ToBytes(key ?? (await fetchPushKey(target)));
  const registration = await readyRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as unknown as BufferSource,
    });
  }
  await request(target, PATH_SUBS, {
    method: "POST",
    body: JSON.stringify({ deviceId: ensureDeviceId(), subscription: subscription.toJSON() }),
  });
  return subscription;
}

/** Отписка: сначала снимаем на сервере, потом в браузере (чтобы не осталось мёртвой записи). */
export async function unsubscribePush(target: PushTarget): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  try {
    await request(target, PATH_SUBS, {
      method: "DELETE",
      body: JSON.stringify({ deviceId: ensureDeviceId(), endpoint: subscription.endpoint }),
    });
  } catch (e) {
    // Сервер мог уже забыть подписку — локальную всё равно снимаем.
    if (!(e instanceof PushError && (e.status === 404 || e.status === 410))) throw e;
  }
  await subscription.unsubscribe();
}

/** Сколько устройств подписано у этого владельца и есть ли среди них текущее. */
export interface PushStatus {
  count: number;
  subscribed: boolean;
  limit: number;
}

/** Статус подписок на сервере. */
export async function fetchPushStatus(target: PushTarget): Promise<PushStatus> {
  const payload = await request<Partial<PushStatus>>(target, PATH_SUBS);
  return {
    count: Number(payload?.count ?? 0),
    subscribed: Boolean(payload?.subscribed),
    limit: Number(payload?.limit ?? 0),
  };
}

/** Проверочный push текущему устройству; возвращает число доставленных. */
export async function sendTestPush(target: PushTarget): Promise<number> {
  const payload = await request<{ sent?: number }>(target, PATH_TEST, { method: "POST" });
  return Number(payload?.sent ?? 0);
}
