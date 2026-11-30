/**
 * Уведомления о готовом ответе агента.
 *
 * Настройки лежат в localStorage, разрешение спрашиваем только по кнопке.
 * Уведомление показывается, лишь когда вкладка не на виду (по умолчанию):
 * открытый чат и так видно, а лишний системный тост мешает.
 *
 * Push при закрытой Gena — отдельный слой (`push.ts`): здесь только общие
 * настройки, чтобы раздел «Уведомления» читал их из одного места.
 */

import { translate } from "@/i18n";

export const NOTIFICATIONS_KEY = "gena.notifications.v1";

/** Сколько ждём между двумя уведомлениями об одном диалоге. */
export const ANSWER_NOTICE_GAP_MS = 15_000;

/** Разрешённые события: локальные — ответ, push — чужие сообщения и доступ. */
export interface NotificationSettings {
  /** Уведомлять о готовом ответе агента. */
  answer: boolean;
  /** Только когда вкладка не в фокусе. */
  onlyHidden: boolean;
  /** Push при закрытой Gena: сообщение в диалог извне. */
  pushMessages: boolean;
  /** Push при закрытой Gena: срок доступа к серверу истекает. */
  pushAccess: boolean;
}

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  answer: true,
  onlyHidden: true,
  pushMessages: true,
  pushAccess: true,
};

export type PermissionState = "granted" | "denied" | "default" | "unsupported";

/** Минимум от Notification API, который нам нужен (удобно и в тестах, и в проде). */
export interface PermissionApi {
  readonly permission: NotificationPermission;
}

/** Хранилище может быть недоступно (приватный режим) — тогда только умолчания. */
function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Настройки из хранилища; битые поля заменяются умолчаниями. */
export function loadNotificationSettings(storage: Storage | null = safeStorage()): NotificationSettings {
  const fallback = { ...DEFAULT_NOTIFICATIONS };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(NOTIFICATIONS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NotificationSettings> | null;
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      answer: asBool(parsed.answer, fallback.answer),
      onlyHidden: asBool(parsed.onlyHidden, fallback.onlyHidden),
      pushMessages: asBool(parsed.pushMessages, fallback.pushMessages),
      pushAccess: asBool(parsed.pushAccess, fallback.pushAccess),
    };
  } catch {
    return fallback;
  }
}

export function saveNotificationSettings(
  settings: NotificationSettings,
  storage: Storage | null = safeStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(NOTIFICATIONS_KEY, JSON.stringify(settings));
  } catch {
    // Хранилище переполнено или закрыто — настройки останутся на эту сессию.
  }
}

/** Текущее разрешение браузера; в старых браузерах Notification нет вовсе. */
export function notificationPermission(
  api: PermissionApi | undefined = typeof Notification === "undefined" ? undefined : Notification,
): PermissionState {
  if (!api) return "unsupported";
  const state = api.permission;
  return state === "granted" || state === "denied" ? state : "default";
}

/** Спросить разрешение — только по явному действию пользователя. */
export async function requestNotificationPermission(): Promise<PermissionState> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return notificationPermission();
  try {
    await Notification.requestPermission();
  } catch {
    return "denied";
  }
  return notificationPermission();
}

/** Вкладка не на виду: свёрнута, в фоне или другой таб активен. */
export function pageHidden(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "hidden" || document.hidden === true;
}

/**
 * Показывать ли локальное уведомление. Чистая функция — вся политика здесь.
 */
export function shouldNotifyAnswer(
  settings: NotificationSettings,
  permission: PermissionState,
  hidden: boolean,
): boolean {
  if (!settings.answer) return false;
  if (permission !== "granted") return false;
  if (settings.onlyHidden && !hidden) return false;
  return true;
}

const COLLAPSE_RE = /\s+/g;

/** Текст уведомления: пробелы схлопнуты, длинный ответ обрезан. */
export function noticeBody(text: string, max = 160): string {
  const flat = String(text ?? "")
    .replace(COLLAPSE_RE, " ")
    .trim();
  if (!flat) return "";
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}

export interface AnswerNoticeInput {
  sessionId: string;
  agentName?: string;
  /** Текст ответа; в защищённом режиме вместо него — общая фраза. */
  text: string;
  /** Сессия в защищённом режиме: тело уведомления без содержимого. */
  generic?: boolean;
}

export interface AnswerNoticeDeps {
  settings?: NotificationSettings;
  permission?: PermissionState;
  hidden?: boolean;
  now?: number;
  show?: (title: string, body: string, tag: string) => void;
}

const lastAnswerAt = new Map<string, number>();

/** Сброс троттлинга — для тестов и смены настроек. */
export function resetAnswerNoticeThrottle(): void {
  lastAnswerAt.clear();
}

/**
 * Показать уведомление о готовом ответе. Возвращает true, если оно ушло.
 *
 * Троттлинг по диалогу: два ответа подряд в одном диалоге не дают два тоста.
 */
export function notifyAnswer(input: AnswerNoticeInput, deps: AnswerNoticeDeps = {}): boolean {
  const settings = deps.settings ?? loadNotificationSettings();
  const permission = deps.permission ?? notificationPermission();
  const hidden = deps.hidden ?? pageHidden();
  if (!shouldNotifyAnswer(settings, permission, hidden)) return false;

  const now = deps.now ?? Date.now();
  const previous = lastAnswerAt.get(input.sessionId);
  if (previous !== undefined && now - previous < ANSWER_NOTICE_GAP_MS) return false;
  lastAnswerAt.set(input.sessionId, now);

  const title = input.agentName ? `Gena · ${input.agentName}` : "Gena";
  const body = input.generic ? translate("chat.notify.generic") : noticeBody(input.text);
  const tag = `gena-answer-${input.sessionId}`;

  if (deps.show) {
    deps.show(title, body || translate("chat.notify.generic"), tag);
    return true;
  }
  if (typeof Notification === "undefined") return false;
  try {
    new Notification(title, {
      body: body || translate("chat.notify.generic"),
      tag,
      icon: "./icon-192.png",
    });
    return true;
  } catch {
    return false;
  }
}
