import { describe, expect, it } from "vitest";
import {
  canIssueInvite,
  inviteAcceptBlock,
  inviteCode,
  inviteIdFromCode,
  inviteIsOpen,
  invitePreview,
  type Invite,
} from "./invite";

const owner = { memberKind: "person" as const, status: "owner" as const, canAddOwnModel: false };
const member = { memberKind: "person" as const, status: "member" as const, canAddOwnModel: false };
const memberWithModel = { memberKind: "person" as const, status: "member" as const, canAddOwnModel: true };

describe("canIssueInvite", () => {
  it("человека зовёт только владелец или админ", () => {
    expect(canIssueInvite("person", owner)).toBe(true);
    expect(canIssueInvite("person", member)).toBe(false);
  });

  it("свою модель участник зовёт, если право выдано", () => {
    expect(canIssueInvite("model", memberWithModel)).toBe(true);
    expect(canIssueInvite("agent", member)).toBe(false);
  });

  it("канал и проект приглашает владелец или админ", () => {
    expect(canIssueInvite("channel", owner)).toBe(true);
    expect(canIssueInvite("project", member)).toBe(false);
  });
});

describe("inviteIsOpen", () => {
  it("без срока открыто, после срока закрыто", () => {
    expect(inviteIsOpen({}, 10)).toBe(true);
    expect(inviteIsOpen({ expiresAt: 20 }, 10)).toBe(true);
    expect(inviteIsOpen({ expiresAt: 10 }, 10)).toBe(false);
    expect(inviteIsOpen({ revoked: true }, 10)).toBe(false);
  });
});

const modelInvite: Invite = {
  id: "inv-1",
  kind: "model",
  targetId: "model-1",
  createdBy: "person:local",
  placeId: "local",
  contact: {
    name: "Helper",
    address: "http://127.0.0.1:9",
    protocol: "openai",
    sealedKey: "enc:v1:secret",
  },
};

describe("invitePreview", () => {
  it("показывает место и прячет запечатанный ключ", () => {
    const preview = invitePreview(modelInvite, 10);
    expect(preview.placeId).toBe("local");
    expect(preview.contactName).toBe("Helper");
    expect(preview.hasSealedKey).toBe(true);
    expect(JSON.stringify(preview)).not.toContain("enc:v1:secret");
    expect(inviteIdFromCode(inviteCode("inv-1"))).toBe("inv-1");
  });
});

describe("inviteAcceptBlock", () => {
  it("участник не принимает приглашение человека", () => {
    const invite: Invite = {
      id: "inv-person",
      kind: "person",
      targetId: "person-2",
      createdBy: "person:local",
      placeId: "local",
      personName: "Anna",
    };
    expect(inviteAcceptBlock(invite, member, 10)).toBe("forbidden");
    expect(inviteAcceptBlock(invite, owner, 10)).toBeNull();
  });

  it("владелец принимает приглашение модели, пока код открыт", () => {
    expect(inviteAcceptBlock(modelInvite, owner, 10)).toBeNull();
    expect(inviteAcceptBlock({ ...modelInvite, expiresAt: 10 }, owner, 10)).toBe("closed");
    expect(inviteAcceptBlock({ ...modelInvite, deviceLimit: 1, usedDevices: 1 }, owner, 10)).toBe("exhausted");
  });
});
