import type { LocaleKey } from "@/i18n/types";
import type { TranslateFn } from "@/i18n/types";

/**
 * Коды ошибок справочника токенов → ключи текстов.
 *
 * Коды приходят от сервиса (`TokenError.code`), а не из UI: неизвестный код
 * показываем как «не удалось сохранить», чтобы новая ошибка бэкенда не
 * превращалась в пустую плашку.
 */
const TOKEN_ERROR_KEYS = new Map<string, LocaleKey>([
  ["name_required", "tokens.error.name_required"],
  ["name_invalid", "tokens.error.name_invalid"],
  ["name_duplicate", "tokens.error.name_duplicate"],
  ["value_required", "tokens.error.value_required"],
  ["save_failed", "tokens.error.save_failed"],
  ["insecure_context", "tokens.error.insecure_context"],
]);

export function tokenErrorText(code: string, t: TranslateFn): string {
  return t(TOKEN_ERROR_KEYS.get(code) ?? "tokens.error.save_failed");
}

