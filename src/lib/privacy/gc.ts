/**
 * Уборка авто-токенов-сирот (M6).
 *
 * Авто-запись живёт, пока её `⟦имя⟧` есть в черновике или в истории диалога.
 * Переписал реплику, отправил и забыл — значение больше не нужно, и держать
 * его в справочнике опасно: это лишняя копия приватного текста.
 *
 * Токен, который уже ушёл в отправленном сообщении, не трогаем: иначе
 * история останется с `⟦имя⟧` без значения и перестанет раскрываться.
 */

import { formatToken } from "@/domain/token/format";
import type { TokenEntry } from "@/lib/tokens/registry";

/**
 * Идентификаторы авто-записей диалога, которых нет ни в одном из текстов.
 * `texts` — черновик и содержимое сообщений в том виде, как они хранятся
 * (с токенами внутри).
 */
export function gcAutoTokens(
  entries: readonly TokenEntry[],
  sessionId: string | null,
  texts: readonly string[],
): string[] {
  const haystack = texts.join("\n");
  return entries
    .filter((entry) => entry.source === "auto")
    .filter((entry) => (sessionId ? entry.sessionId === sessionId : !entry.sessionId))
    .filter((entry) => !haystack.includes(formatToken(entry.name)))
    .map((entry) => entry.id);
}

/**
 * Все авто-записи диалога — для удаления вместе с диалогом. Здесь история
 * не защищает: вместе с диалогом пропадает и она.
 */
export function autoTokenIdsOfSession(
  entries: readonly TokenEntry[],
  sessionId: string | null,
): string[] {
  return entries
    .filter((entry) => entry.source === "auto")
    .filter((entry) => (sessionId ? entry.sessionId === sessionId : !entry.sessionId))
    .map((entry) => entry.id);
}
