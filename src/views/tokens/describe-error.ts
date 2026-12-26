import { isLocaleKey, type LocaleKey, type TranslateFn } from "@/i18n/types";
import { TRANSFER_MIN_PASSWORD } from "@/lib/tokens/transfer";

/** Человеческий текст ошибки справочника: по коду — перевод, иначе как есть. */
export function describeTokenError(e: unknown, t: TranslateFn): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && isLocaleKey(`tokens.error.${code}`)) {
    return t(`tokens.error.${code}` as LocaleKey, { min: TRANSFER_MIN_PASSWORD });
  }
  return e instanceof Error ? e.message : String(e);
}
