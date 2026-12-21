import { describe, expect, it } from "vitest";
import { canAddOwnModel, canAddPerson, membershipScopeKey } from "./member";

describe("canAddPerson", () => {
  it("владелец и админ-человек добавляют людей", () => {
    expect(canAddPerson({ memberKind: "person", status: "owner" })).toBe(true);
    expect(canAddPerson({ memberKind: "person", status: "admin" })).toBe(true);
  });

  it("участник и агент людей не добавляют", () => {
    expect(canAddPerson({ memberKind: "person", status: "member" })).toBe(false);
    expect(canAddPerson({ memberKind: "agent", status: "admin" })).toBe(false);
    expect(canAddPerson(null)).toBe(false);
  });
});

describe("canAddOwnModel", () => {
  it("участник добавляет свою модель только с правом", () => {
    expect(canAddOwnModel({ status: "member", canAddOwnModel: true })).toBe(true);
    expect(canAddOwnModel({ status: "member", canAddOwnModel: false })).toBe(false);
    expect(canAddOwnModel({ status: "owner", canAddOwnModel: false })).toBe(true);
  });
});

describe("membershipScopeKey", () => {
  it("разводит одинаковые id разных областей", () => {
    expect(membershipScopeKey("channel", "x")).toBe("channel:x");
    expect(membershipScopeKey("place", "x")).toBe("place:x");
  });
});
