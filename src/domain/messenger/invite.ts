/**
 * Приглашение: человек, модель, агент, место, канал, чат или проект.
 *
 * Секреты устройства в приглашение не кладутся. Человека зовёт только
 * владелец или админ. Срок в прошлом приглашение закрывает.
 */

import type { Protocol } from "@/domain/agent";
import type { Membership } from "./member";
import { canAddOwnModel, canAddPerson } from "./member";

export type InviteKind = "person" | "model" | "agent" | "place" | "channel" | "chat" | "project";

/** Префикс кода приглашения. QR несёт тот же текст, отдельного формата нет. */
export const INVITE_CODE_PREFIX = "gena-invite:";

/** Контакт модели или агента внутри приглашения. Ключ в превью не отдаётся. */
export interface InviteContact {
  name: string;
  address: string;
  protocol?: Protocol;
  llmModel?: string;
  sealedKey?: string;
}

export interface Invite {
  id: string;
  kind: InviteKind;
  targetId: string;
  createdBy: string;
  expiresAt?: number;
  deviceLimit?: number;
  placeId?: string;
  code?: string;
  usedDevices?: number;
  revoked?: boolean;
  createdAt?: number;
  personName?: string;
  contact?: InviteContact;
  /** Кто принял приглашение. Имя хранится с момента принятия. */
  accepted?: { memberId: string; name: string; at: number }[];
  /** Роль канала, на которую зовут человека. */
  roleId?: string;
  roleName?: string;
  /** Принявший может передать роль своей модели или агенту. */
  allowDelegate?: boolean;
}

/** Что можно показать до принятия. Запечатанного ключа здесь нет. */
export interface InvitePreview {
  kind: InviteKind;
  targetId: string;
  placeId: string;
  contactName: string;
  expiresAt: number | null;
  deviceLimit: number | null;
  usedDevices: number;
  open: boolean;
  hasSealedKey: boolean;
}

export type InviteReject = "closed" | "forbidden" | "exhausted" | "incomplete";

export function inviteIsOpen(invite: Pick<Invite, "expiresAt" | "revoked">, now: number): boolean {
  if (invite.revoked) return false;
  if (invite.expiresAt == null) return true;
  return invite.expiresAt > now;
}

export function inviteCode(id: string): string {
  return `${INVITE_CODE_PREFIX}${id}`;
}

export function inviteIdFromCode(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed.startsWith(INVITE_CODE_PREFIX)) return null;
  const id = trimmed.slice(INVITE_CODE_PREFIX.length).trim();
  return id || null;
}

function deviceLimitOf(invite: Pick<Invite, "deviceLimit">): number | null {
  return typeof invite.deviceLimit === "number" && invite.deviceLimit > 0 ? invite.deviceLimit : null;
}

export function invitePreview(invite: Invite, now: number): InvitePreview {
  return {
    kind: invite.kind,
    targetId: invite.targetId,
    placeId: invite.placeId?.trim() || "",
    contactName: invite.contact?.name || invite.personName || "",
    expiresAt: invite.expiresAt ?? null,
    deviceLimit: deviceLimitOf(invite),
    usedDevices: invite.usedDevices ?? 0,
    open: inviteIsOpen(invite, now),
    hasSealedKey: Boolean(invite.contact?.sealedKey),
  };
}

/** Почему приглашение нельзя принять. `null` — можно. */
export function inviteAcceptBlock(
  invite: Invite,
  actor: Pick<Membership, "memberKind" | "status" | "canAddOwnModel"> | null | undefined,
  now: number,
): InviteReject | null {
  if (!inviteIsOpen(invite, now)) return "closed";
  const limit = deviceLimitOf(invite);
  if (limit != null && (invite.usedDevices ?? 0) >= limit) return "exhausted";
  if (invite.kind === "person" && !canAddPerson(actor)) return "forbidden";
  if ((invite.kind === "model" || invite.kind === "agent") && !canAddOwnModel(actor)) return "forbidden";
  if (
    invite.kind !== "person" &&
    invite.kind !== "model" &&
    invite.kind !== "agent" &&
    !(actor?.memberKind === "person" && (actor.status === "owner" || actor.status === "admin"))
  ) {
    return "forbidden";
  }
  if ((invite.kind === "model" || invite.kind === "agent") && !invite.contact?.name.trim()) {
    return "incomplete";
  }
  if (invite.kind === "person" && !invite.personName?.trim()) return "incomplete";
  if (!invite.placeId?.trim()) return "incomplete";
  return null;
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
