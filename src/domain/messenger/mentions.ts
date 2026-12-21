/**
 * Обращение через @ в чате или канале.
 *
 * В подсказку попадают только участники этой комнаты. Модель зовётся,
 * лишь когда её имя стоит после @ и она есть в комнате.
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
