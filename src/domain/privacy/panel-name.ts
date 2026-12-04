/**
 * Имя для панели токена: из `⟦имя⟧`, нормализации или нейтрального fallback.
 *
 * Сырое значение ПД («100 рублей») именем не бывает — тогда берём fallback
 * (база из автотокена / модели). Чистая функция: без DOM и без i18n.
 */
import { normalizeTokenName, parseTokens } from "@/domain/token/format";

/** Фрагмент — ровно один канонический токен `⟦имя⟧`. */
export function soleTokenName(raw: string): string | null {
  const text = String(raw ?? "");
  const tokens = parseTokens(text);
  if (tokens.length !== 1) return null;
  const only = tokens[0]!;
  if (only.start !== 0 || only.end !== text.length) return null;
  const name = normalizeTokenName(only.name);
  return name || null;
}

/** Имя для панели: без скобок токена и без подстановки сырого значения. */
export function cleanSuggestName(raw: string, fallback: string): string {
  const fromBrackets = soleTokenName(raw);
  if (fromBrackets) return fromBrackets;
  const normalized = normalizeTokenName(raw);
  if (normalized && normalized !== raw.trim()) return normalized;
  // Сырое «100 рублей» именем не бывает — берём нейтральный fallback.
  if (!normalized || /\s/.test(normalized) || /^\d/.test(normalized)) return fallback;
  return normalized;
}

/**
 * Что поставить вместо `⟦имя⟧` при снятии токена.
 *
 * Порядок: форма вхождения → видимая подпись → канон записи → само имя.
 * Никогда не возвращаем `⟦…⟧`: в режиме «токены» видимая подпись часто
 * совпадает со скобками, и иначе токен «снимался» сам в себя.
 */
export function valueForUntokenize(options: {
  form?: string | null;
  visible?: string | null;
  entryValue?: string | null;
  name: string;
}): string {
  for (const raw of [options.form, options.visible, options.entryValue]) {
    const text = String(raw ?? "").trim();
    if (!text) continue;
    if (soleTokenName(text)) continue;
    return text;
  }
  const name = normalizeTokenName(options.name);
  return name || String(options.name ?? "").trim();
}
