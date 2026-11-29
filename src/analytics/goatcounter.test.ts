import { describe, expect, it } from "vitest";
import { isReportPath } from "./goatcounter";

describe("путь отчёта GoatCounter", () => {
  it("пропускает события Gena и просмотры вкладок", () => {
    for (const path of [
      "visit/app",
      "page/tokens",
      "chat/simple",
      "chat/protected",
      "click/github",
      "click/site/openrouter",
      "provider/openrouter/deepseek-flash",
      "protocol/pico_ws/picoclaw",
      "model/gpt-4.1-mini",
      "language/ru",
      "/chat",
    ]) {
      expect(isReportPath(path)).toBe(true);
    }
  });

  it("режет чужие адреса и мусор из 404", () => {
    for (const path of [
      "/wave-roblox-executor",
      "/wave-roblox-executor | Gena (AI Chat)",
      "/index.html",
      "/a/b/c/d",
      "https://evil.example/x",
      "../secret",
      "",
      "page/Токены",
    ]) {
      expect(isReportPath(path)).toBe(false);
    }
  });
});
