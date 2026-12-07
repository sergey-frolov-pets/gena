/**
 * Состояние раздела «Уведомления»: настройки + разрешение браузера.
 *
 * Чистый слой без DOM-разметки: `ChatView` берёт отсюда настройки для тоста,
 * `ConnectionsView` — переключатели и кнопки. Логика хранения и политика —
 * в `@/lib/notifications`, здесь только реактивная обвязка.
 */

import { ref, type Ref } from "vue";
import {
  loadNotificationSettings,
  notificationPermission,
  requestNotificationPermission,
  saveNotificationSettings,
  type NotificationSettings,
  type PermissionState,
} from "@/lib/ui/notifications";

export interface NotificationsState {
  settings: Ref<NotificationSettings>;
  permission: Ref<PermissionState>;
  /** Включить/выключить одно поле настроек и сразу сохранить. */
  patch: (next: Partial<NotificationSettings>) => void;
  /** Спросить разрешение у браузера — только по кнопке. */
  ask: () => Promise<PermissionState>;
  /** Перечитать разрешение (после возврата на вкладку или смены настроек браузера). */
  refreshPermission: () => PermissionState;
}

export function useNotificationsState(): NotificationsState {
  const settings = ref<NotificationSettings>(loadNotificationSettings());
  const permission = ref<PermissionState>(notificationPermission());

  function patch(next: Partial<NotificationSettings>): void {
    const merged = { ...settings.value, ...next };
    settings.value = merged;
    saveNotificationSettings(merged);
  }

  async function ask(): Promise<PermissionState> {
    permission.value = await requestNotificationPermission();
    return permission.value;
  }

  function refreshPermission(): PermissionState {
    permission.value = notificationPermission();
    return permission.value;
  }

  return { settings, permission, patch, ask, refreshPermission };
}
