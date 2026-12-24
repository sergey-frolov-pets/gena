/**
 * Группы списка чатов и каналов.
 *
 * «Без группировки» оставляет один блок. Иначе строки собираются
 * по ключу, а порядок групп — первое появление строки в текущем списке.
 */

export const LIST_GROUP_NONE = "none";
export const LIST_GROUP_PLACE = "place";
export const LIST_GROUP_PROJECT = "project";
export const LIST_GROUP_AGENT = "agent";

export type ListGroupMode =
  | typeof LIST_GROUP_NONE
  | typeof LIST_GROUP_PLACE
  | typeof LIST_GROUP_PROJECT
  | typeof LIST_GROUP_AGENT;

export interface ListGroup<T> {
  key: string;
  title: string;
  items: T[];
}

export function groupList<T>(
  items: readonly T[],
  mode: ListGroupMode,
  keyOf: (item: T) => string,
  titleOf: (key: string) => string,
): ListGroup<T>[] {
  if (mode === LIST_GROUP_NONE) {
    return [{ key: LIST_GROUP_NONE, title: "", items: [...items] }];
  }
  const groups: ListGroup<T>[] = [];
  const index = new Map<string, ListGroup<T>>();
  for (const item of items) {
    const key = keyOf(item);
    let group = index.get(key);
    if (!group) {
      group = { key, title: titleOf(key), items: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}
