/**
 * Массовые действия со справочником: перенос в диалог / в общую коллекцию.
 *
 * Значения на диск не пишем иначе, чем через `saveToken`/`saveTokens` —
 * здесь только сборка входа: id и поля записи сохраняем, меняем только
 * принадлежность (sessionId / shared).
 */

import type { TokenEntry, TokenInput } from "./registry";

/** Куда перенести выбранные записи. */
export type TokenMoveTarget =
  | { kind: "shared" }
  | { kind: "session"; sessionId: string };

/**
 * Вход для `saveToken`/`saveTokens`: та же запись, другая принадлежность.
 *
 * Для общей коллекции `sessionId: ""` сбрасывает прежний диалог
 * (пустая строка в `sessionFields` не попадает в запись).
 */
export function tokenMoveInput(entry: TokenEntry, target: TokenMoveTarget): TokenInput {
  const base: TokenInput = {
    id: entry.id,
    name: entry.name,
    value: entry.value,
    ...(entry.variants && entry.variants.length > 0 ? { variants: entry.variants } : {}),
    ...(entry.note ? { note: entry.note } : {}),
    ...(entry.caseSensitive ? { caseSensitive: true } : {}),
    ...(entry.type ? { type: entry.type } : {}),
    ...(entry.ordinal !== undefined ? { ordinal: entry.ordinal } : {}),
    ...(entry.source ? { source: entry.source } : {}),
    ...(entry.confidence !== undefined ? { confidence: entry.confidence } : {}),
  };
  if (target.kind === "shared") {
    return { ...base, shared: true, sessionId: "" };
  }
  return { ...base, shared: false, sessionId: target.sessionId };
}

/** Переключить id в наборе выбранных (иммутабельно для Vue). */
export function toggleSelectedId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/**
 * Выбрать все из `ids` или снять выбор с них.
 * `select` — true: добавить, false: убрать, иначе — инверт по покрытию.
 */
export function setSelectedIds(
  selected: ReadonlySet<string>,
  ids: readonly string[],
  select?: boolean,
): Set<string> {
  const next = new Set(selected);
  const allOn = ids.length > 0 && ids.every((id) => next.has(id));
  const want = select === undefined ? !allOn : select;
  for (const id of ids) {
    if (want) next.add(id);
    else next.delete(id);
  }
  return next;
}
