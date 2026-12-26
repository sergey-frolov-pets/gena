import { tokenIsCommon, type TokenEntry } from "@/lib/tokens/registry";

/** Что показывать: всё, общие маски или маски отдельных чатов. */
export type MaskScope = "all" | "shared" | "chat";

/**
 * Строки списка: по фильтру и поиску, имена по алфавиту («имя2» раньше «имя10»).
 *
 * Ищем и по самому значению, и по другим написаниям: человек помнит фамилию,
 * а не номер маски.
 */
export function filterMasks(
  entries: readonly TokenEntry[],
  query: string,
  scope: MaskScope,
  locale = "ru",
): TokenEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  return entries
    .filter((entry) => scope === "all" || tokenIsCommon(entry) === (scope === "shared"))
    .filter(
      (entry) =>
        !needle ||
        [entry.name, entry.value, entry.note ?? "", ...(entry.variants ?? [])].some((text) =>
          text.toLocaleLowerCase().includes(needle),
        ),
    )
    .sort((a, b) => collator.compare(a.name, b.name));
}
