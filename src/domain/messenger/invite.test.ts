import { describe, expect, it } from "vitest";
import { canIssueInvite, inviteIsOpen } from "./invite";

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
  });
});
