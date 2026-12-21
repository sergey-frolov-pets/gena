/**
 * Приглашение: человек, модель, агент, место, канал, чат или проект.
 *
 * Секреты устройства в приглашение не кладутся. Человека зовёт только
 * владелец или админ. Срок в прошлом приглашение закрывает.
 */

import type { Membership } from "./member";
import { canAddOwnModel, canAddPerson } from "./member";

export type InviteKind = "person" | "model" | "agent" | "place" | "channel" | "chat" | "project";

export interface Invite {
  id: string;
  kind: InviteKind;
  targetId: string;
  createdBy: string;
  expiresAt?: number;
  deviceLimit?: number;
}

export function inviteIsOpen(invite: Pick<Invite, "expiresAt">, now: number): boolean {
  if (invite.expiresAt == null) return true;
  return invite.expiresAt > now;
}

/** Кто может выпустить приглашение этого типа. */
export function canIssueInvite(
  kind: InviteKind,
  actor: Pick<Membership, "memberKind" | "status" | "canAddOwnModel"> | null | undefined,
): boolean {
  if (!actor) return false;
  if (kind === "person") return canAddPerson(actor);
  if (kind === "model" || kind === "agent") return canAddOwnModel(actor);
  return actor.memberKind === "person" && (actor.status === "owner" || actor.status === "admin");
}
