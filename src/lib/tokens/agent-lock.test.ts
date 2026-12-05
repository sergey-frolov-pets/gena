import { describe, expect, it } from "vitest";
import { agentRequiresTokens, tokenModeLockReason } from "./agent-lock";

describe("agentRequiresTokens", () => {
  it("флаг агента включает защиту", () => {
    expect(agentRequiresTokens({ tokenOnly: true })).toBe(true);
  });

  it("без флага или без агента защиты нет", () => {
    expect(agentRequiresTokens({ tokenOnly: false })).toBe(false);
    expect(agentRequiresTokens({})).toBe(false);
    expect(agentRequiresTokens(null)).toBe(false);
    expect(agentRequiresTokens(undefined)).toBe(false);
  });
});

describe("tokenModeLockReason", () => {
  it("флаг агента важнее локальных связей", () => {
    expect(tokenModeLockReason(["вклад"], true)).toBe("agent");
    expect(tokenModeLockReason([], true)).toBe("agent");
  });

  it("без флага агента решают связи диалога", () => {
    expect(tokenModeLockReason(["вклад"], false)).toBe("links");
    expect(tokenModeLockReason([], false)).toBeNull();
  });
});

describe("agentRequiresTokens и режимы", () => {
  it("trusted и auto доверены самим режимом", () => {
    expect(agentRequiresTokens({ privacy: "trusted", address: "https://other.test" })).toBe(false);
    expect(agentRequiresTokens({ privacy: "auto", address: "https://other.test" })).toBe(false);
  });

  it("старая запись без режима сохраняет прежнее поведение", () => {
    expect(agentRequiresTokens({ address: "https://other.test" })).toBe(false);
  });

  it("режим tokens требует защиту всегда", () => {
    expect(agentRequiresTokens({ privacy: "tokens", address: "https://api.example.com" })).toBe(true);
  });
});
