/**
 * Логика панели щита (M5): какие типы включены, что видно построчно,
 * как вернуть значение авто-токена в черновик.
 *
 * Вынесено из компонента: тесты идут в vitest без DOM (environment: node),
 * а компонент остаётся тонкой разметкой.
 */

import { formatToken } from "@/domain/token/format";

import type { Finding, FindingType } from "@/domain/privacy/detect";

/** Чип типа: сколько находок и включён ли тип. */
export interface TypeChip {
  type: FindingType;
  count: number;
  on: boolean;
}

/**
 * Порядок типов — как они встретились в тексте: список в панели не прыгает
 * при каждом новом скане.
 */
export function typeChips(
  findings: readonly Finding[],
  off: ReadonlySet<FindingType>,
): TypeChip[] {
  const order: FindingType[] = [];
  const counts = new Map<FindingType, number>();
  for (const finding of findings) {
    if (!counts.has(finding.type)) order.push(finding.type);
    counts.set(finding.type, (counts.get(finding.type) ?? 0) + 1);
  }
  return order.map((type) => ({
    type,
    count: counts.get(type) ?? 0,
    on: !off.has(type),
  }));
}

/** Снять или поставить галочку типа, не меняя исходный набор. */
export function toggleType(
  off: ReadonlySet<FindingType>,
  type: FindingType,
): Set<FindingType> {
  const next = new Set(off);
  if (next.has(type)) next.delete(type);
  else next.add(type);
  return next;
}

/** Находки включённых типов — только их панель показывает построчно. */
export function visibleFindings(
  findings: readonly Finding[],
  off: ReadonlySet<FindingType>,
): Finding[] {
  return findings.filter((finding) => !off.has(finding.type));
}

/**
 * Заменить все `⟦имя⟧` в черновике значением. `hits` — сколько вхождений
 * нашлось: ноль значит «в тексте токена уже нет, только запись справочника».
 */
export function restoreTokenValue(
  text: string,
  name: string,
  value: string,
): { text: string; hits: number } {
  const parts = text.split(formatToken(name));
  return { text: parts.join(value), hits: parts.length - 1 };
}

/**
 * Токен встречается в отправленной истории — запись удалять нельзя,
 * иначе прошлые сообщения перестанут раскрываться.
 */
export function tokenUsedInHistory(history: string, name: string): boolean {
  return history.includes(formatToken(name));
}
