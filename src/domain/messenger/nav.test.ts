import { describe, expect, it } from "vitest";
import { HOME_PATH, openPlace, openRoom, shellBack } from "./nav";

describe("shellBack", () => {
  it("с комнаты возвращает к месту, с места — к последним", () => {
    const room = openRoom("local", "s1", "Пенсия");
    expect(shellBack(room)).toEqual(openPlace("local"));
    expect(shellBack(openPlace("local"))).toEqual(HOME_PATH);
    expect(shellBack(HOME_PATH)).toEqual(HOME_PATH);
  });
});
