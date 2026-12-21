import { afterEach, describe, expect, it } from "vitest";
import { inviteCode, type Invite } from "@/domain/messenger/invite";
import { closeDb, getAgent, putInvite } from "@/storage/db";
import { listMemberships } from "@/storage/db";
import { acceptInviteCode, issueInvite, placeHasMember, previewInviteCode } from "./invite-accept";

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
});
