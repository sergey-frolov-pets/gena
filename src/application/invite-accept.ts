/**
 * Выпуск и принятие приглашения без экрана.
 *
 * Превью не содержит запечатанный ключ. Приглашение человека без статуса
 * владельца или админа отклоняется. Модель после принятия становится
 * контактом выбранного места.
 */

import {
  inviteAcceptBlock,
  inviteCode,
  inviteIdFromCode,
  invitePreview,
  type Invite,
  type InvitePreview,
  type InviteReject,
} from "@/domain/messenger/invite";
import type { Membership } from "@/domain/messenger/member";
import { contactKindOf } from "@/domain/messenger/roster";
import { DEFAULT_AGENT_SETTINGS } from "@/storage/types";
import { canIssueInvite } from "@/domain/messenger/invite";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import { getInvite, getRoom, listMemberships, putAgent, putInvite, putMembership, putRoom } from "@/storage/db";
import { seatMember } from "@/domain/messenger/channel-roles";
import { newId } from "@/shared/id";

export type InviteActor = Pick<Membership, "memberKind" | "status" | "canAddOwnModel"> & {
  memberId?: string;
  name?: string;
};

export interface AcceptInviteResult {
  ok: boolean;
  reason?: InviteReject | "unknown";
  preview?: InvitePreview;
  contactId?: string;
}

export async function previewInviteCode(code: string, now: number): Promise<InvitePreview | null> {
  const id = inviteIdFromCode(code);
  if (!id) return null;
  const invite = await getInvite(id);
  if (!invite) return null;
  return invitePreview(invite, now);
}

export async function acceptInviteCode(
  code: string,
  actor: InviteActor,
  now: number,
): Promise<AcceptInviteResult> {
  const id = inviteIdFromCode(code);
  if (!id) return { ok: false, reason: "unknown" };
  const invite = await getInvite(id);
  if (!invite) return { ok: false, reason: "unknown" };
  const preview = invitePreview(invite, now);
  const block = inviteAcceptBlock(invite, actor, now);
  if (block) return { ok: false, reason: block, preview };

  const placeId = invite.placeId!.trim();
  let contactId = invite.targetId;

  if (invite.kind === "model" || invite.kind === "agent") {
    const contact = invite.contact!;
    contactId = newId(invite.kind);
    await putAgent({
      id: contactId,
      name: contact.name.trim(),
      address: contact.address.trim(),
      sealedKey: contact.sealedKey ?? "",
      protocol: contact.protocol,
      settings: { ...DEFAULT_AGENT_SETTINGS, llmModel: contact.llmModel?.trim() ?? "" },
      createdAt: now,
      updatedAt: now,
    });
    await putMembership({
      id: newId("mem"),
      scope: "place",
      scopeId: placeId,
      memberId: contactId,
      memberKind: contactKindOf(contact.protocol),
      status: "member",
      canAddOwnModel: false,
      name: contact.name.trim(),
    });
  }

  if (invite.kind === "person") {
    contactId = invite.targetId || newId("person");
    await putMembership({
      id: newId("mem"),
      scope: "place",
      scopeId: placeId,
      memberId: contactId,
      memberKind: "person",
      status: "member",
      canAddOwnModel: false,
      name: invite.personName!.trim(),
    });
  }

  if (invite.kind === "place" || invite.kind === "channel" || invite.kind === "chat" || invite.kind === "project") {
    const scope = invite.kind === "place" ? "place" : invite.kind;
    const scopeId = invite.kind === "place" ? placeId : invite.targetId;
    contactId = actor.memberId?.trim() || LOCAL_PERSON_ID;
    await putMembership({
      id: newId("mem"),
      scope,
      scopeId,
      memberId: contactId,
      memberKind: "person",
      status: "member",
      canAddOwnModel: invite.kind === "channel" && invite.allowDelegate === true,
      ...(invite.kind === "channel" && invite.roleName ? { role: invite.roleName } : {}),
      ...(actor.name?.trim() ? { name: actor.name.trim() } : {}),
    });
    if (invite.kind === "channel" && invite.roleId) {
      const room = await getRoom(invite.targetId);
      if (room) {
        await putRoom({
          ...room,
          channelRoles: seatMember(room.channelRoles ?? [], invite.roleId, invite.roleName || invite.roleId, contactId),
          updatedAt: now,
        });
      }
    }
  }

  const acceptorId = actor.memberId?.trim() || LOCAL_PERSON_ID;
  const acceptorName = actor.name?.trim() || acceptorId;
  const next: Invite = {
    ...invite,
    code: invite.code || inviteCode(invite.id),
    usedDevices: (invite.usedDevices ?? 0) + 1,
    accepted: [...(invite.accepted ?? []), { memberId: acceptorId, name: acceptorName, at: now }],
  };
  await putInvite(next);
  return { ok: true, preview, contactId };
}

export interface IssueInviteInput {
  kind: Invite["kind"];
  targetId: string;
  placeId: string;
  createdBy: string;
  expiresAt?: number;
  deviceLimit?: number;
  personName?: string;
  contact?: Invite["contact"];
  roleId?: string;
  roleName?: string;
  allowDelegate?: boolean;
}

/** Выпустить приглашение. Экран выпуска этим не открывается. */
export async function issueInvite(
  input: IssueInviteInput,
  actor: InviteActor,
  now: number,
): Promise<{ ok: true; invite: Invite; code: string } | { ok: false; reason: InviteReject }> {
  if (!canIssueInvite(input.kind, actor)) return { ok: false, reason: "forbidden" };
  if (!input.placeId.trim() || !input.targetId.trim()) return { ok: false, reason: "incomplete" };
  if ((input.kind === "model" || input.kind === "agent") && !input.contact?.name.trim()) {
    return { ok: false, reason: "incomplete" };
  }
  if (input.kind === "person" && !input.personName?.trim()) return { ok: false, reason: "incomplete" };
  const invite: Invite = {
    id: newId("inv"),
    kind: input.kind,
    targetId: input.targetId.trim(),
    createdBy: input.createdBy,
    placeId: input.placeId.trim(),
    expiresAt: input.expiresAt,
    deviceLimit: input.deviceLimit,
    personName: input.personName,
    contact: input.contact,
    roleId: input.roleId,
    roleName: input.roleName,
    allowDelegate: input.allowDelegate,
    usedDevices: 0,
    createdAt: now,
  };
  invite.code = inviteCode(invite.id);
  await putInvite(invite);
  return { ok: true, invite, code: invite.code };
}

/** Отозвать может автор или владелец и админ места. */
export function canRevokeInvite(
  invite: Pick<Invite, "createdBy" | "revoked">,
  actor: Pick<Membership, "memberKind" | "status"> & { memberId?: string },
): boolean {
  if (invite.revoked) return false;
  if (actor.memberId && invite.createdBy === actor.memberId) return true;
  return actor.memberKind === "person" && (actor.status === "owner" || actor.status === "admin");
}

export async function revokeInvite(
  id: string,
  actor: Pick<Membership, "memberKind" | "status"> & { memberId?: string },
): Promise<boolean> {
  const invite = await getInvite(id);
  if (!invite || !canRevokeInvite(invite, actor)) return false;
  await putInvite({ ...invite, revoked: true });
  return true;
}

/** Состав места после принятия: контакт должен быть в списке. */
export async function placeHasMember(placeId: string, memberId: string): Promise<boolean> {
  const rows = await listMemberships("place", placeId);
  return rows.some((row) => row.memberId === memberId);
}
