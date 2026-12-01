/**
 * Контекст нового диалога: какой проект выбран в шапке и нужен ли новый экран.
 *
 * Правило Сергея (01.12.2026): проект, выбранный сверху, — это контекст для
 * новых сессий, а не только фильтр истории. Поэтому выбор проекта из другого
 * диалога обязан открыть «Новый диалог», даже если этот проект уже активен.
 */

/** Проект, в который попадёт первая реплика: диалога нет — берём выбранный сверху. */
export function draftProjectId(
  currentProjectId: string | null | undefined,
  activeProjectId: string | null | undefined,
): string | undefined {
  return (currentProjectId ?? activeProjectId) ?? undefined;
}

/**
 * Нужен ли экран «Новый диалог» после выбора проекта.
 *
 * Открытого диалога нет — экран уже пустой, ничего не делаем.
 * Диалог уже в выбранном проекте — остаёмся в нём.
 * Диалог из другого проекта (или проект сменили) — начинаем новый.
 */
export function shouldStartDraft(
  currentProjectId: string | null | undefined,
  chosenProjectId: string | null | undefined,
  hasSession: boolean,
): boolean {
  if (!hasSession) return false;
  return (currentProjectId ?? null) !== (chosenProjectId ?? null);
}
