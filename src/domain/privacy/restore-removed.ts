/**
 * Снятие удалённых соответствий из текста: `⟦имя⟧` → значение.
 *
 * После удаления записи из «Соответствий» скобки в черновике и ленте
 * иначе остаются и продолжают краситься как токены.
 */
import { parseTokens, tokenNameKey } from "@/domain/token/format";
import { valueForUntokenize } from "./panel-name";

export type RemovedTokenValue = {
  name: string;
  value?: string | null;
};

/**
 * Заменить в тексте все `⟦имя⟧` из `removed` на значения.
 *
 * `resolve` — форма вхождения (черновик / сообщение); без неё берём
 * канон записи или само имя. Справа налево, чтобы смещения не плыли.
 */
export function restoreRemovedTokenNames(
  text: string,
  removed: readonly RemovedTokenValue[],
  resolve?: (name: string, index: number, start: number) => string | null | undefined,
): string {
  const byKey = new Map<string, RemovedTokenValue>();
  for (const entry of removed) {
    const key = tokenNameKey(entry.name);
    if (key) byKey.set(key, entry);
  }
  if (byKey.size === 0) return String(text ?? "");

  const source = String(text ?? "");
  const counters = new Map<string, number>();
  const planned: { start: number; end: number; name: string; index: number }[] = [];
  for (const token of parseTokens(source)) {
    const key = tokenNameKey(token.name);
    if (!byKey.has(key)) continue;
    const index = counters.get(key) ?? 0;
    counters.set(key, index + 1);
    planned.push({ start: token.start, end: token.end, name: token.name, index });
  }
  if (planned.length === 0) return source;

  let next = source;
  for (let i = planned.length - 1; i >= 0; i -= 1) {
    const item = planned[i]!;
    const entry = byKey.get(tokenNameKey(item.name));
    const form = resolve?.(item.name, item.index, item.start);
    const value = valueForUntokenize({
      form,
      entryValue: entry?.value,
      name: item.name,
    });
    next = next.slice(0, item.start) + value + next.slice(item.end);
  }
  return next;
}
