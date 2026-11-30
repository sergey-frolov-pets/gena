import { describe, expect, it } from "vitest";

import { tokenErrorKey } from "./errors";

describe("tokenErrorKey", () => {
  it("переводит известные коды в ключи словаря", () => {
    expect(tokenErrorKey("name_duplicate")).toBe("tokens.error.name_duplicate");
    expect(tokenErrorKey("insecure_context")).toBe("tokens.error.insecure_context");
  });

  it("неизвестный код даёт общее сообщение о сохранении", () => {
    expect(tokenErrorKey("что-то-новое")).toBe("tokens.error.save_failed");
    expect(tokenErrorKey("")).toBe("tokens.error.save_failed");
  });
});
