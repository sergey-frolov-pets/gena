import { afterEach, describe, expect, it } from "vitest";
import { inviteCode, type Invite } from "@/domain/messenger/invite";
import { closeDb, getAgent, getInvite, getRoom, putInvite, putRoom } from "@/storage/db";
import { listMemberships } from "@/storage/db";
import { acceptInviteCode, issueInvite, placeHasMember, previewInviteCode, revokeInvite } from "./invite-accept";

const DB_NAME = "gena";
const owner = { memberKind: "person" as const, status: "owner" as const, canAddOwnModel: true };
const member = { memberKind: "person" as const, status: "member" as const, canAddOwnModel: false };

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

async function save(invite: Invite): Promise<void> {
  await putInvite({ ...invite, code: inviteCode(invite.id), placeId: invite.placeId ?? "local" });
}

describe("acceptInviteCode", () => {
  it("приглашение модели добавляет контакт в выбранное место", async () => {
    await save({
      id: "inv-model",
      kind: "model",
      targetId: "draft",
      createdBy: "person:local",
      placeId: "local",
      contact: {
        name: "Helper",
        address: "http://127.0.0.1:9",
        protocol: "openai",
        sealedKey: "enc:v1:secret",
      },
    });
    const preview = await previewInviteCode(inviteCode("inv-model"), 10);
    expect(JSON.stringify(preview)).not.toContain("enc:v1:secret");

    const accepted = await acceptInviteCode(inviteCode("inv-model"), owner, 10);
    expect(accepted.ok).toBe(true);
    expect(accepted.contactId).toBeTruthy();
    const agent = await getAgent(accepted.contactId!);
    expect(agent?.name).toBe("Helper");
    expect(agent?.sealedKey).toBe("enc:v1:secret");
    expect(await placeHasMember("local", accepted.contactId!)).toBe(true);
  });

  it("приглашение человека без статуса админа отклоняется", async () => {
    await save({
      id: "inv-person",
      kind: "person",
      targetId: "person-anna",
      createdBy: "person:local",
      placeId: "local",
      personName: "Anna",
    });
    const rejected = await acceptInviteCode(inviteCode("inv-person"), member, 10);
    expect(rejected).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await placeHasMember("local", "person-anna")).toBe(false);
  });

  it("владелец выпускает приглашение канала, участник после принятия входит в состав", async () => {
    const issued = await issueInvite({
      kind: "channel",
      targetId: "channel-1",
      placeId: "local",
      createdBy: "person:local",
      deviceLimit: 1,
    }, owner, 10);
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    const denied = await issueInvite({
      kind: "channel",
      targetId: "channel-1",
      placeId: "local",
      createdBy: "person:member",
    }, member, 10);
    expect(denied).toMatchObject({ ok: false, reason: "forbidden" });

    const accepted = await acceptInviteCode(issued.code, { ...owner, memberId: "person-guest" }, 10);
    expect(accepted.ok).toBe(true);
    const rows = await listMemberships("channel", "channel-1");
    expect(rows.some((row) => row.memberId === "person-guest")).toBe(true);

    const again = await acceptInviteCode(issued.code, { ...member, memberId: "person-other" }, 10);
    expect(again).toMatchObject({ ok: false, reason: "exhausted" });
  });

  it("принятие роли сажает человека, хранит имя и отзыв закрывает приглашение", async () => {
    await putRoom({
      id: "channel-role",
      placeId: "local",
      kind: "channel",
      title: "Смета",
      createdAt: 1,
      updatedAt: 1,
    });
    const issued = await issueInvite({
      kind: "channel",
      targetId: "channel-role",
      placeId: "local",
      createdBy: "person:local",
      roleId: "author",
      roleName: "Автор",
      allowDelegate: true,
    }, owner, 20);
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    const accepted = await acceptInviteCode(issued.code, { ...owner, memberId: "person-anna", name: "Анна" }, 21);
    expect(accepted.ok).toBe(true);
    const room = await getRoom("channel-role");
    expect(room?.channelRoles).toEqual([{ roleId: "author", roleName: "Автор", memberIds: ["person-anna"] }]);
    const stored = await getInvite(issued.invite.id);
    expect(stored?.accepted).toEqual([{ memberId: "person-anna", name: "Анна", at: 21 }]);
    const membership = (await listMemberships("channel", "channel-role")).find((row) => row.memberId === "person-anna");
    expect(membership).toMatchObject({ name: "Анна", role: "Автор", canAddOwnModel: true });
    expect(await revokeInvite(issued.invite.id, { ...member, memberId: "person-anna" })).toBe(false);
    expect(await revokeInvite(issued.invite.id, { ...owner, memberId: "person:local" })).toBe(true);
    expect((await getInvite(issued.invite.id))?.revoked).toBe(true);
  });
});
