/**
 * Починка токенов в ответе модели.
 *
 * Модель переписывает токены по-своему: `【имя1】`, `[имя1]`, `⟦имя\_1⟧`,
 * `⟦имя 1⟧`. Точный поиск такого имени не находит, и человек видит вместо
 * значения скобки. Здесь искажённая запись возвращается к канону, но только
 * когда имя узнаётся однозначно: чужое значение хуже нераскрытого токена.
 */

import { formatToken, tokenNameKey } from "./format";

/** Скобки, которыми модели подменяют `⟦…⟧`, и сами `⟦…⟧` с искажённым именем. */
const FANCY = /[⟦〚【]([^⟦⟧〚〛【】\r\n]{1,120})[⟧〛】]/g;
/**
 * Одиночные `[…]` — ещё и ссылки, индексы и сноски, поэтому берём только
 * отдельно стоящие имена с номером (`[имя1]`), и не внутри кода.
 */
const SQUARE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)|(?<![\p{L}\p{N}\]\[!\\])\[([^[\]\r\n]{2,80})\](?![([:])/gu;

/** Имя без того, что модель добавляет или теряет: пробелы, дефисы, экранирование. */
function looseKey(name: string): string {
  return tokenNameKey(name.normalize("NFC")).replace(/[\s_\\*-]+/g, "");
}

export function repairTokens(text: string, names: readonly string[]): string {
  const source = String(text ?? "");
  if (!source || names.length === 0) return source;
  const exact = new Map<string, string>();
  /** null — под ключ подходят несколько имён, угадывать нельзя. */
  const loose = new Map<string, string | null>();
  for (const name of names) {
    exact.set(tokenNameKey(name), name);
    const key = looseKey(name);
    if (!key) continue;
    const other = loose.get(key);
    loose.set(key, other === undefined || other === name ? name : null);
  }
  const find = (raw: string): string | undefined =>
    exact.get(tokenNameKey(raw)) ?? loose.get(looseKey(raw)) ?? undefined;

  return source
    .replace(FANCY, (raw: string, inner: string) => {
      const name = find(inner);
      return name ? formatToken(name) : raw;
    })
    .replace(SQUARE, (raw: string, code: string | undefined, inner: string) => {
      if (code !== undefined || !/\d/.test(inner)) return raw;
      const name = find(inner);
      return name ? formatToken(name) : raw;
    });
}
