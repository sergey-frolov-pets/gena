import { computed, ref, type Ref } from "vue";
import { formatToken } from "@/domain/token/format";
import { findSelectionEntry, type SelectionEntry } from "@/domain/token/selection";
import type { TranslateFn } from "@/i18n/types";
import type { OccurrenceTarget } from "./useOccurrences";

export interface SelectionDeps {
  /** Записи справочника с падежами: по ним узнаём знакомое значение. */
  entries: () => readonly SelectionEntry[];
  tokenSession: () => boolean;
  /** Первая отправка в токеновом диалоге ждёт подтверждения — плашка молчит. */
  pendingSend: Ref<boolean>;
  occurrences: {
    token: Ref<string>;
    needle: Ref<string>;
    total: Ref<number>;
    current: Ref<OccurrenceTarget | null>;
  };
  t: TranslateFn;
}

/**
 * Выделение в поле ввода и плашка под полем.
 *
 * Плашка живёт под полем, а не у выделения: на телефоне браузерное меню
 * выделения закрывает половину экрана. Здесь же — имя нового токена, признак
 * «учитывать регистр» и «общий», плюс счётчики серии замен вхождений.
 */
export function useSelectionBanner(deps: SelectionDeps) {
  /** Выделенный фрагмент поля ввода. */
  const range = ref<{ start: number; end: number; text: string } | null>(null);
  /** Имя нового токена, когда выделенного фрагмента ещё нет в справочнике. */
  const name = ref("");
  /** Новый токен: искать значение с учётом регистра. Свойство записи, по умолчанию выкл. */
  const caseSensitive = ref(false);
  /** Новый токен общий: его значение подсвечивается и в других диалогах. */
  const shared = ref(false);
  /**
   * Фрагмент, для которого имя уже предложено: повторные события `select`
   * не должны затирать то, что человек успел ввести.
   */
  const source = ref("");
  /** Подтверждение замены известного значения: карточку имени не показываем. */
  const confirm = ref<SelectionEntry | null>(null);
  /**
   * Фрагмент, для которого человек нажал «Другой»: имя предложенной записи
   * не подходит, показываем карточку нового токена, даже если значение знакомо.
   */
  const forcedNew = ref<string | null>(null);

  /** Запись справочника, совпадающая с текущим выделением. */
  const match = computed<SelectionEntry | null>(() => {
    const current = range.value;
    if (!current) return null;
    if (forcedNew.value !== null && forcedNew.value === current.text) return null;
    return findSelectionEntry(current.text, deps.entries());
  });

  /** Выделен ровно канонический токен этой записи — заменять нечего. */
  const alreadyToken = computed(() => {
    const current = range.value;
    const found = match.value;
    if (!current || !found) return false;
    return current.text.trim() === formatToken(found.name);
  });

  const banner = computed(() => {
    if (!deps.tokenSession()) return false;
    if (deps.pendingSend.value) return false;
    if (alreadyToken.value) return true;
    if (range.value && !match.value) return true;
    return (
      (Boolean(match.value) || Boolean(deps.occurrences.token.value)) &&
      deps.occurrences.total.value > 1
    );
  });

  const fragment = computed(() => range.value?.text ?? deps.occurrences.needle.value);
  const token = computed(() => match.value?.name ?? deps.occurrences.token.value);

  /** Где находится текущее вхождение — подпись в плашке. */
  const scope = computed(() => {
    const target = deps.occurrences.current.value;
    if (!target || target.scope !== "message") return "";
    return target.role === "user" ? deps.t("chat.tokens.inMyMessage") : deps.t("chat.tokens.inAgentMessage");
  });

  function clear(): void {
    range.value = null;
    name.value = "";
    caseSensitive.value = false;
    shared.value = false;
    source.value = "";
    confirm.value = null;
    forcedNew.value = null;
  }

  return {
    selectionRange: range,
    selectionName: name,
    selectionCaseSensitive: caseSensitive,
    selectionShared: shared,
    selectionSource: source,
    selectionConfirm: confirm,
    selectionForcedNew: forcedNew,
    selectionMatch: match,
    selectionAlreadyToken: alreadyToken,
    selectionBanner: banner,
    bannerFragment: fragment,
    bannerToken: token,
    bannerScope: scope,
    clearSelection: clear,
  };
}
