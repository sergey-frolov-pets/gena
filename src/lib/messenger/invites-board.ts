/**
 * Доска приглашений открывается из меню шапки приложения.
 * Оболочка мессенджера читает этот флаг и показывает окно.
 */
import { ref } from "vue";

export const invitesBoardOpen = ref(false);

export function openInvitesBoard(): void {
  invitesBoardOpen.value = true;
}

export function closeInvitesBoard(): void {
  invitesBoardOpen.value = false;
}
