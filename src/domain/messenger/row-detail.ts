/**
 * Вторая строка списка: место и состав.
 *
 * Состав — имена из «Можно звать». Нет никого — остаётся только место.
 */

export const ROW_DETAIL_SEPARATOR = " · ";
export const ROW_NAME_SEPARATOR = ", ";

export function rowDetailLine(placeTitle: string, memberNames: readonly string[]): string {
  const names = memberNames.map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) return placeTitle;
  if (!placeTitle) return names.join(ROW_NAME_SEPARATOR);
  return `${placeTitle}${ROW_DETAIL_SEPARATOR}${names.join(ROW_NAME_SEPARATOR)}`;
}

/** Имена состава. Нет поля engage — запасной участник старого чата. Пустой список — никого. */
export function engageMemberNames(
  engage: readonly { memberId: string }[] | undefined,
  fallbackMemberId: string | undefined,
  nameOf: (memberId: string) => string | undefined,
): string[] {
  const ids = engage ? engage.map((item) => item.memberId) : fallbackMemberId ? [fallbackMemberId] : [];
  const names: string[] = [];
  for (const id of ids) {
    const name = nameOf(id)?.trim();
    if (!name || names.includes(name)) continue;
    names.push(name);
  }
  return names;
}
