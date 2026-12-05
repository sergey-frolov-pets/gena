import { describe, expect, it } from "vitest";

import {
    isLegacyPrivacy,
    privacyBadge,
    providerHost,
    resolvePrivacyMode,
} from "@/domain/privacy/mode";

describe("resolvePrivacyMode", () => {
  it("старый флаг сильнее нового поля", () => {
    expect(resolvePrivacyMode({ tokenOnly: true, privacy: "trusted" })).toBe("tokens");
    expect(resolvePrivacyMode({ privacy: "tokens" })).toBe("tokens");
  });

  it("нет поля — режим совместимости", () => {
    expect(resolvePrivacyMode({})).toBe("trusted");
    expect(resolvePrivacyMode(null)).toBe("trusted");
    expect(resolvePrivacyMode(undefined)).toBe("trusted");
  });

  it("мусор в поле читается как совместимость", () => {
    expect(resolvePrivacyMode({ privacy: "что-то" as never })).toBe("trusted");
  });

  it("старой записью считается только отсутствие поля", () => {
    expect(isLegacyPrivacy({})).toBe(true);
    expect(isLegacyPrivacy({ privacy: "auto" })).toBe(false);
  });
});

describe("providerHost", () => {
  it("понимает адрес со схемой и без", () => {
    expect(providerHost("https://API.Example.com/v1/chat")).toBe("api.example.com");
    expect(providerHost("api.example.com")).toBe("api.example.com");
    expect(providerHost("wss://agent.example.com/ws")).toBe("agent.example.com");
  });

  it("пустой и битый адрес дают пустую строку", () => {
    expect(providerHost("")).toBe("");
    expect(providerHost(undefined)).toBe("");
    expect(providerHost("   ")).toBe("");
  });
});

describe("privacyBadge", () => {
  it("режимы и совместимость", () => {
    expect(privacyBadge({ privacy: "tokens" })).toBe("tokens");
    expect(privacyBadge({ privacy: "trusted", address: "https://api.example.com" })).toBe("trusted");
    expect(privacyBadge({ privacy: "trusted", address: "https://other.test" })).toBe("trusted");
    expect(privacyBadge({ privacy: "auto" })).toBe("auto");
    expect(privacyBadge({ address: "https://api.example.com" })).toBe("legacy");
  });
});
