import { describe, expect, it } from "vitest";
import {
  canAddOwnModelToRoom,
  canWritePersonMessage,
  personDeliveryAvailable,
  personMessageBody,
} from "./people";

describe("personDeliveryAvailable", () => {
  it("локальное место переписку человека не открывает", () => {
    expect(personDeliveryAvailable("local")).toBe(false);
    expect(personDeliveryAvailable("")).toBe(false);
    expect(personDeliveryAvailable("srv1")).toBe(true);
  });
});

describe("personMessageBody", () => {
  it("оставляет маску как набрана и не подставляет значение", () => {
    expect(personMessageBody("  договор с ⟦заказчик⟧  ")).toBe("договор с ⟦заказчик⟧");
    expect(personMessageBody("   ")).toBeNull();
  });
});

describe("canWritePersonMessage", () => {
  const member = { memberKind: "person" as const, status: "member" as const };

  it("участник пишет только в свою комнату", () => {
    expect(canWritePersonMessage(member, true)).toBe(true);
    expect(canWritePersonMessage(member, false)).toBe(false);
  });

  it("модель сообщение человека не пишет", () => {
    expect(canWritePersonMessage({ memberKind: "model", status: "member" }, true)).toBe(false);
  });
});

describe("canAddOwnModelToRoom", () => {
  it("участник без права свою модель не добавляет", () => {
    expect(canAddOwnModelToRoom({ status: "member", canAddOwnModel: false })).toBe(false);
    expect(canAddOwnModelToRoom({ status: "member", canAddOwnModel: true })).toBe(true);
  });
});
