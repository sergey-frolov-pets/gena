import { describe, expect, it } from "vitest";
import type { TranslateFn } from "@/i18n/types";
import { tokenErrorText } from "@/domain/tokens/errorText";

/** Подставной переводчик: возвращает сам ключ, чтобы видеть, какой выбран. */
const t: TranslateFn = (key) => String(key);

describe("tokenErrorText", () => {
  it("переводит известные коды в свои ключи", () => {
    expect(tokenErrorText("name_duplicate", t)).toBe("tokens.error.name_duplicate");
    expect(tokenErrorText("value_required", t)).toBe("tokens.error.value_required");
    expect(tokenErrorText("insecure_context", t)).toBe("tokens.error.insecure_context");
  });

  it("неизвестный код показывает «не удалось сохранить», а не пустую плашку", () => {
    expect(tokenErrorText("что-то новое", t)).toBe("tokens.error.save_failed");
    expect(tokenErrorText("", t)).toBe("tokens.error.save_failed");
  });

  it("не подставляет свойства прототипа вместо ключа", () => {
    expect(tokenErrorText("constructor", t)).toBe("tokens.error.save_failed");
    expect(tokenErrorText("__proto__", t)).toBe("tokens.error.save_failed");
  });
});
