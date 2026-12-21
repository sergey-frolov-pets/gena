import { describe, expect, it } from "vitest";
import { crumbBack, HOME_CRUMB_ID, pathCrumbs } from "./crumbs";

describe("pathCrumbs", () => {
  it("без места остаётся только дом", () => {
    expect(pathCrumbs()).toEqual([{ level: "home", id: HOME_CRUMB_ID, title: "" }]);
  });

  it("комната без места в путь не попадает", () => {
    expect(pathCrumbs(undefined, { id: "r1", title: "Чат" })).toEqual([
      { level: "home", id: HOME_CRUMB_ID, title: "" },
    ]);
  });

  it("стрелка с комнаты поднимает к месту, с места — к дому", () => {
    const crumbs = pathCrumbs({ id: "local", title: "Это устройство" }, { id: "chat:s1", title: "Вопрос" });
    expect(crumbBack(crumbs)?.level).toBe("place");
    expect(crumbBack(crumbs.slice(0, 2))?.level).toBe("home");
    expect(crumbBack(crumbs.slice(0, 1))).toBeNull();
  });
});
