/**
 * Обращение через @ в чате или канале.
 *
 * В подсказку попадают только участники этой комнаты. Если моделей и агентов
 * несколько, модель зовётся лишь когда её имя стоит после @ и она есть в комнате.
 * Если в комнате ровно одна модель или один агент, сообщение без @ идёт к нему.
 */

export type MentionKind = "person" | "model" | "agent";

export interface MentionTarget {
  id: string;
  name: string;
  kind: MentionKind;
}

export interface MentionQuery {
  start: number;
  query: string;
}

/** Незакрытое @ перед курсором. Собака внутри слова, как в почте, не считается. */
export function mentionQuery(text: string, cursor: number): MentionQuery | null {
  const end = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, end);
  const start = before.lastIndexOf("@");
  if (start < 0) return null;
  if (start > 0 && !/\s/.test(before[start - 1] ?? "")) return null;
  const query = before.slice(start + 1);
  if (query.includes("\n")) return null;
  return { start, query };
}

/** Участники, чьё имя начинается с набранного после @. */
export function mentionChoices(query: string, targets: readonly MentionTarget[]): MentionTarget[] {
  const needle = query.trim().toLowerCase();
  return targets.filter((target) => target.name.trim() !== "" && target.name.toLowerCase().startsWith(needle));
}

/** Подставить имя участника вместо незакрытого @. */
export function applyMention(text: string, cursor: number, name: string): { text: string; cursor: number } {
  const found = mentionQuery(text, cursor);
  if (!found) return { text, cursor };
  const inserted = `@${name} `;
  const next = text.slice(0, found.start) + inserted + text.slice(cursor);
  return { text: next, cursor: found.start + inserted.length };
}

/** Кого назвали через @. Длинное имя важнее короткого префикса. */
export function mentionedTargets(text: string, targets: readonly MentionTarget[]): MentionTarget[] {
  const sorted = [...targets]
    .filter((target) => target.name.trim() !== "")
    .sort((a, b) => b.name.length - a.name.length);
  const found: MentionTarget[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "@") continue;
    if (index > 0 && !/\s/.test(text[index - 1] ?? "")) continue;
    const rest = text.slice(index + 1).toLowerCase();
    const hit = sorted.find((target) => rest.startsWith(target.name.toLowerCase()));
    if (hit && !found.some((item) => item.id === hit.id)) found.push(hit);
  }
  return found;
}

/** Первая упомянутая модель или агент, которого можно звать в этой комнате. */
export function mentionedModel(
  text: string,
  targets: readonly MentionTarget[],
  allowedIds: ReadonlySet<string> | null,
): MentionTarget | null {
  for (const target of mentionedTargets(text, targets)) {
    if (target.kind === "person") continue;
    if (allowedIds && !allowedIds.has(target.id)) continue;
    return target;
  }
  return null;
}

/**
 * Единственная модель или агент этой комнаты.
 * Люди в счёт не входят. Если моделей и агентов не ровно один — null.
 */
export function soleModel(
  targets: readonly MentionTarget[],
  allowedIds: ReadonlySet<string> | null,
): MentionTarget | null {
  const models = targets.filter((target) => {
    if (target.kind === "person" || target.name.trim() === "") return false;
    if (allowedIds && !allowedIds.has(target.id)) return false;
    return true;
  });
  return models.length === 1 ? models[0] ?? null : null;
}

/**
 * Кого звать этим текстом.
 * Явный @ важнее умолчания. Без @ зовётся единственная модель или агент.
 * Если назван человек или чужая модель, умолчание не подставляется.
 */
export function addressedModel(
  text: string,
  targets: readonly MentionTarget[],
  allowedIds: ReadonlySet<string> | null,
): MentionTarget | null {
  const named = mentionedModel(text, targets, allowedIds);
  if (named) return named;
  if (mentionedTargets(text, targets).length > 0) return null;
  return soleModel(targets, allowedIds);
}
