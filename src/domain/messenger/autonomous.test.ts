import { describe, expect, it } from "vitest";
import { AUTONOMOUS_TURN_LIMIT, shouldContinueAutonomous } from "./autonomous";
import { ROLE_AUTONOMOUS, ROLE_CODE } from "./member";

describe("shouldContinueAutonomous", () => {
  it("продолжает только автономную роль и останавливается на потолке", () => {
    expect(shouldContinueAutonomous({
      role: ROLE_AUTONOMOUS,
      block: null,
      turnsDone: 0,
      stopped: false,
    })).toBe(true);
    expect(shouldContinueAutonomous({
      role: ROLE_CODE,
      block: null,
      turnsDone: 0,
      stopped: false,
    })).toBe(false);
    expect(shouldContinueAutonomous({
      role: ROLE_AUTONOMOUS,
      block: "cap",
      turnsDone: 1,
      stopped: false,
    })).toBe(false);
    expect(shouldContinueAutonomous({
      role: ROLE_AUTONOMOUS,
      block: null,
      turnsDone: 0,
      stopped: true,
    })).toBe(false);
    expect(shouldContinueAutonomous({
      role: ROLE_AUTONOMOUS,
      block: null,
      turnsDone: AUTONOMOUS_TURN_LIMIT,
      stopped: false,
    })).toBe(false);
  });
});
