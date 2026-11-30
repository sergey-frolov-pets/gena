/** Коды ошибок сохранения токена → ключи словаря. */
export const TOKEN_ERROR_KEYS: Record<string, string> = {
  name_required: "tokens.error.name_required",
  name_invalid: "tokens.error.name_invalid",
  name_duplicate: "tokens.error.name_duplicate",
  value_required: "tokens.error.value_required",
  save_failed: "tokens.error.save_failed",
  insecure_context: "tokens.error.insecure_context",
};

/** Ключ словаря для кода ошибки; неизвестный код — «не удалось сохранить». */
export function tokenErrorKey(code: string): string {
  return TOKEN_ERROR_KEYS[code] ?? "tokens.error.save_failed";
}
