import { describe, expect, it } from "vitest";
import { HOME_PATH, openPlace, openRoom, shellBack } from "./nav";

describe("shellBack", () => {
  it("с комнаты возвращает к месту, с места — к последним", () => {
    const room = openRoom("local", "s1", "Пенсия");
    expect(room.roomKind).toBe("chat");
    expect(shellBack(room)).toEqual(openPlace("local"));
    expect(openRoom("local", null, "Проект", { kind: "project", projectId: "p1" }).projectId).toBe("p1");
    expect(shellBack(openPlace("local"))).toEqual(HOME_PATH);
    expect(shellBack(HOME_PATH)).toEqual(HOME_PATH);
  });
});
