/**
 * Режим приватности подключения.
 *
 * `tokens`  — диалоги этого агента всегда защищённые, снять защиту из чата нельзя.
 * `trusted` — разрешено отправлять открытый текст, но только провайдеру из списка
 *             доверенных; иначе агент ведёт себя как `tokens` (тихий откат).
 * `auto`    — открытый текст разрешён, но перед отправкой показываются автоподсказки
 *             найденных сущностей (этап M3); провайдер из списка — обязательное условие.
 *
 * Старое поле `tokenOnly` никуда не делось: записи, созданные до M2, читаются как
 * `tokens`, а отсутствие обоих полей — как `trusted` в режиме совместимости
 * (агент уже работал открытым текстом, задним числом поведение не меняем).
 */

/** Режим приватности подключения (перенесён из `@/storage/types`). */
export type PrivacyMode = "trusted" | "tokens" | "auto";

/** Все допустимые режимы — для схемы и UI. */
export const PRIVACY_MODES: readonly PrivacyMode[] = ["trusted", "tokens", "auto"];

interface PrivacyCarrier {
  privacy?: PrivacyMode;
  tokenOnly?: boolean;
  address?: string;
}

export function isPrivacyMode(value: unknown): value is PrivacyMode {
  return typeof value === "string" && (PRIVACY_MODES as readonly string[]).includes(value);
}

/** Режим подключения. Старый флаг `tokenOnly` сильнее нового поля. */
export function resolvePrivacyMode(agent?: PrivacyCarrier | null): PrivacyMode {
  if (agent?.tokenOnly === true) return "tokens";
  const mode = agent?.privacy;
  return isPrivacyMode(mode) ? mode : "trusted";
}

/** Агент создан до M2: режим не выбран, работаем по прежним правилам. */
export function isLegacyPrivacy(agent?: PrivacyCarrier | null): boolean {
  return !isPrivacyMode(agent?.privacy);
}

/** Хост из адреса агента; пустая строка, если адрес не разбирается. */
export function providerHost(address: string | undefined): string {
  const raw = (address ?? "").trim();
  if (!raw) return "";
  try {
    return new URL(raw.includes("://") ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Что показать рядом с подключением.
 * Доверенность задаётся режимом агента: отдельного списка хостов нет.
 */
export type PrivacyBadge = "tokens" | "auto" | "trusted" | "legacy";

export function privacyBadge(agent: PrivacyCarrier | null | undefined): PrivacyBadge {
  const mode = resolvePrivacyMode(agent);
  if (mode === "tokens") return "tokens";
  if (isLegacyPrivacy(agent)) return "legacy";
  return mode === "auto" ? "auto" : "trusted";
}
