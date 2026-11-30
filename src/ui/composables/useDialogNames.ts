import type { Ref } from "vue";
import { isValidTokenName, tokenNameKey } from "@/domain/token/format";
import { upsertAlias } from "@/domain/token/dialog-alias";
import { tokenEntryByName } from "@/lib/tokens/registry";
import type { TranslateFn } from "@/i18n/types";

/** Имя, заданное записи этого диалога вместо общего токена справочника. */
export interface PendingAlias {
  name: string;
  source: string;
}

/** Что именам диалога нужно знать о внешнем мире ChatView. */
export interface DialogNamesDeps {
  t: TranslateFn;
  /** Общая строка ошибки чата. */
  error: Ref<string>;
  activeSessionId: () => string | null | undefined;
  /** Имена для записей ещё не созданного диалога. */
  pendingAliases: Ref<PendingAlias[]>;
  setSessionTokenAlias: (id: string, name: string, source: string) => Promise<void>;
}

/** Имена записей внутри диалога: плашка под полем и сохранение связи. */
export function useDialogNames(deps: DialogNamesDeps) {
  const { t, error, activeSessionId, pendingAliases, setSessionTokenAlias } = deps;

  async function saveDialogAlias(name: string, source: string): Promise<void> {
    if (tokenNameKey(name) === tokenNameKey(source)) return;
    const id = activeSessionId();
    if (!id) {
      pendingAliases.value = upsertAlias(pendingAliases.value, name, source);
      return;
    }
    await setSessionTokenAlias(id, name, source);
  }

  /** Имя из плашки: чужая запись справочника не переписывается. */
  async function commitDialogName(name: string, source: string): Promise<string | null> {
    const next = name.trim();
    if (!isValidTokenName(next)) return null;
    const other = tokenEntryByName(next);
    if (other && tokenNameKey(other.name) !== tokenNameKey(source)) {
      error.value = t("tokens.error.name_duplicate");
      return null;
    }
    await saveDialogAlias(next, source);
    return next;
  }

  return { saveDialogAlias, commitDialogName };
}
