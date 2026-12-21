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
import { getInvite, listMemberships, putAgent, putInvite, putMembership } from "@/storage/db";
import { newId } from "@/shared/id";

export type InviteActor = Pick<Membership, "memberKind" | "status" | "canAddOwnModel">;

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

  const next: Invite = {
    ...invite,
    code: invite.code || inviteCode(invite.id),
    usedDevices: (invite.usedDevices ?? 0) + 1,
  };
  await putInvite(next);
  return { ok: true, preview, contactId };
}

/** Состав места после принятия: контакт должен быть в списке. */
export async function placeHasMember(placeId: string, memberId: string): Promise<boolean> {
  const rows = await listMemberships("place", placeId);
  return rows.some((row) => row.memberId === memberId);
}
