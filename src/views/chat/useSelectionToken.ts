/**
 * Токен из выделения: вставить готовый, завести новый или дать имя только
 * этому диалогу.
 *
 * Общая запись справочника при первом использовании становится записью
 * диалога: иначе чужой справочник решает, что попадёт в ленту.
 *
 * Поле ввода трогаем здесь же — после вставки возвращаем каретку и показываем
 * ровно выбранное написание, а не канон справочника.
 */
import { nextTick, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { formatToken, tokenNameKey } from "@/domain/token/format";
import { replaceRange } from "@/domain/token/selection";
import type { FormStore } from "@/lib/tokens/forms";
import { rememberForm } from "@/lib/tokens/forms";
import type { TokenEntry, TokenInput } from "@/lib/tokens/registry";

/** Выделенный фрагмент поля вместе с координатами в черновике. */
export interface SelectionRange {
  start: number;
  end: number;
  text: string;
}

export interface SelectionTokenDeps {
  /** Черновик поля ввода — как он лежит в состоянии, с токенами. */
  draft: Ref<string>;
  /** Запомненные формы: вставка сохраняет исходное написание. */
  tokenForms: FormStore;
  /** Записи справочника, уже привязанные к диалогам. */
  sessionEntries: () => readonly TokenEntry[];
  activeSessionId: () => string | null;
  selectionRange: Ref<SelectionRange | null>;
  selectionName: Ref<string>;
  selectionCaseSensitive: Ref<boolean>;
  selectionShared: Ref<boolean>;
  /** Значение, под которым известна готовая запись (`null` — нужен новый токен). */
  selectionMatch: () => { name: string } | null;
  /** Запись, ждущая подтверждения замены. */
  selectionConfirm: Ref<{ name: string } | null>;
  clearSelection: () => void;
  composerEl: () => HTMLTextAreaElement | null;
  /** Показать в поле актуальное представление черновика. */
  syncComposerField: () => void;
  toVisibleOffset: (tokenText: string, offset: number) => number;
  startOccurrences: (needle: string, name: string) => void;
  settleOccurrences: () => void;
  commitDialogName: (name: string, source: string) => Promise<string | null>;
  saveToken: (input: TokenInput) => Promise<TokenEntry>;
  nextFreeTokenName: (name: string) => string;
  scopeForNewToken: (shared: boolean) => { sessionId?: string; shared: boolean };
  noteSessionToken: (entry: TokenEntry) => void;
  /** Человеческий текст ошибки справочника. */
  describeError: (failure: unknown) => string;
  /** Перевод ключей плашки. */
  t: TranslateFn;
  notice: Ref<string>;
  error: Ref<string>;
}

export function useSelectionToken(deps: SelectionTokenDeps) {
  const {
    draft,
    tokenForms,
    selectionRange,
    selectionName,
    selectionCaseSensitive,
    selectionShared,
    selectionConfirm,
    clearSelection,
    composerEl,
    syncComposerField,
    toVisibleOffset,
    startOccurrences,
    settleOccurrences,
    notice,
    error,
  } = deps;

  /** Запись этого диалога по имени: чужой справочник здесь ничего не решает. */
  function sessionEntryByName(name: string): TokenEntry | undefined {
    const key = tokenNameKey(name);
    return deps.sessionEntries().find((entry) => tokenNameKey(entry.name) === key);
  }

  /**
   * Запись без диалога (старый справочник) привязывается к текущему диалогу:
   * кто первым ею воспользовался, тот и хозяин. Дальше в чужом она не всплывёт.
   */
  async function bindEntryToSession(name: string): Promise<void> {
    const entry = sessionEntryByName(name);
    const sessionId = deps.activeSessionId();
    if (!entry || !sessionId || entry.shared === true || entry.sessionId) return;
    await deps.saveToken({
      id: entry.id,
      name: entry.name,
      value: entry.value,
      note: entry.note,
      variants: entry.variants,
      caseSensitive: entry.caseSensitive,
      sessionId,
      shared: false,
    });
  }

  /** Вставить токен вместо выделенного фрагмента. */
  async function applySelectionToken(name: string): Promise<void> {
    const range = selectionRange.value;
    if (!range) return;
    // Запись старого справочника становится записью этого диалога, не общей.
    await bindEntryToSession(name);
    const needle = range.text;
    // Запоминаем форму выделенного текста: крестик вернёт её, а не канон.
    rememberForm(tokenForms, draft.value, name, range.start, needle);
    const result = replaceRange(draft.value, range.start, range.end, formatToken(name));
    draft.value = result.text;
    clearSelection();
    await nextTick();
    // Поле показывает значение: сразу после вставки в нём оказался бы канон
    // справочника («вклад ВТБ»), а человек выбрал именно эту форму («вклада ВТБ»).
    // Возвращаем в поле ровно выбранное написание — иначе следующая правка поля
    // перезаписала бы форму каноном.
    syncComposerField();
    const area = composerEl();
    if (area) {
      const pos = toVisibleOffset(draft.value, result.caret);
      area.focus();
      area.setSelectionRange(pos, pos);
    }
    // Остальные вхождения того же значения — сразу под рукой.
    startOccurrences(needle, name);
  }

  /** Имя только для этого диалога: справочник остаётся со старым названием. */
  async function applySelectionDialogName(): Promise<void> {
    const match = deps.selectionMatch();
    if (!match) return;
    const name = await deps.commitDialogName(selectionName.value, match.name);
    if (!name) return;
    await applySelectionToken(name);
    settleOccurrences();
  }

  function confirmSelectionReplace(): void {
    const entry = selectionConfirm.value;
    clearSelection();
    if (entry) void applySelectionToken(entry.name).then(settleOccurrences);
  }

  /** Неизвестный фрагмент: имя вводится прямо в плашке под полем. */
  async function createTokenFromSelection(): Promise<void> {
    const range = selectionRange.value;
    const name = selectionName.value.trim();
    if (!range || !name) return;
    error.value = "";
    try {
      const existing = sessionEntryByName(name);
      if (existing) {
        // Старая запись без диалога: привязываем к этому, а не делаем общей.
        await bindEntryToSession(existing.name);
        const own = sessionEntryByName(existing.name) ?? existing;
        const variants = [...(own.variants ?? [])];
        const known = [own.value, ...variants].some(
          (item) => item.trim().toLocaleLowerCase() === range.text.trim().toLocaleLowerCase(),
        );
        if (!known) variants.push(range.text.trim());
        await deps.saveToken({
          id: own.id,
          name: own.name,
          value: own.value,
          variants,
          note: own.note,
          caseSensitive: own.caseSensitive,
          sessionId: own.sessionId,
          shared: own.shared,
        });
        // Выбрано конкретное написание — в поле должно встать оно, а не канон.
        await applySelectionToken(own.name);
        settleOccurrences();
      } else {
        // Имя занято чужим диалогом: нумеруем, чтобы не утащить чужую запись.
        const finalName = deps.nextFreeTokenName(name);
        const created = await deps.saveToken({
          name: finalName,
          value: range.text,
          caseSensitive: selectionCaseSensitive.value,
          ...deps.scopeForNewToken(selectionShared.value),
        });
        deps.noteSessionToken(created);
        await applySelectionToken(finalName);
        settleOccurrences();
        notice.value =
          finalName === name
            ? deps.t("chat.tokens.created")
            : deps.t("chat.tokens.nameTakenOther", { name: finalName });
      }
    } catch (e) {
      error.value = deps.describeError(e);
    }
  }

  return {
    sessionEntryByName,
    bindEntryToSession,
    applySelectionToken,
    applySelectionDialogName,
    confirmSelectionReplace,
    createTokenFromSelection,
  };
}
