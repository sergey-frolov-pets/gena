/**
 * Серия замен вхождений: текущее место, «Заменить все N» с подтверждением
 * и раскладка по ленте и полю.
 *
 * Всё, что здесь происходит, меняет тексты: поле ввода правим сразу, ответы
 * агента — через `editMessage`, поэтому замена в ленте разрешена только в
 * защищённом режиме диалога.
 */
import { computed, nextTick, ref, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import { formatToken } from "@/domain/token/format";
import type { FormStore } from "@/lib/tokens/forms";
import { rememberForm } from "@/lib/tokens/forms";
import type { Occurrence } from "@/lib/tokens/occurrences";
import { findOccurrences, replaceAllInText, replaceSpan } from "@/lib/tokens/occurrences";
import type { Message } from "@/storage/types";
import type { OccurrenceTarget } from "@/ui/composables/useOccurrences";

/** Состояние серии, которое ведёт `useOccurrences`. */
export interface OccurrenceSeries {
  /** Куда указывает текущее вхождение. */
  current: Ref<OccurrenceTarget | null>;
  /** Номер текущего вхождения в списке. */
  index: Ref<number>;
  /** Значение, по которому идёт серия. */
  needle: Ref<string>;
  /** Имя токена, которым заменяем. */
  token: Ref<string>;
  /** Сколько вхождений нашлось. */
  total: Ref<number>;
  /** Учитывать ли регистр при поиске. */
  caseSensitive: Ref<boolean>;
  /** Пересчитать список после правки; вернуть новое число вхождений. */
  refresh: (next?: number, highlightNow?: boolean) => number;
  /** Закрыть серию. */
  finish: () => void;
  /** Состояние серии вообще возможно (есть значение и имя токена). */
  ensure: () => boolean;
}

export interface OccurrenceReplaceDeps {
  /** Черновик поля ввода — как он лежит в состоянии, с токенами. */
  draft: Ref<string>;
  /** Сообщения открытого диалога. */
  messages: Ref<Message[]>;
  /** Запомненные формы: замена сохраняет исходное написание. */
  tokenForms: FormStore;
  /** В защищённом ли режиме диалог: вне его лента не меняется. */
  tokenSession: () => boolean;
  series: OccurrenceSeries;
  /** Правка ответа агента; `null` — не получилось. */
  editMessage: (id: string, content: string) => Promise<Message | null | undefined>;
  /** Снять выделение в поле после замены. */
  clearSelection: () => void;
  /** Значение, для которого предлагается вставка токена. */
  selectionMatch: () => { name: string } | null;
  /** Вставить токен вместо выделенного фрагмента. */
  applySelectionToken: (name: string) => Promise<void>;
  /** Строка-подсказка внизу поля («заменено N»). */
  notice: Ref<string>;
  t: TranslateFn;
}

export function useOccurrenceReplace(deps: OccurrenceReplaceDeps) {
  const { series } = deps;

  /** «Заменить все» ждёт подтверждения: сразу менять десяток вхождений нельзя. */
  const pendingReplaceAll = ref(false);
  /** Сколько вхождений будет заменено — число фиксируем на момент вопроса. */
  const pendingReplaceAllCount = ref(0);
  /** Диалог действительно в защищённом режиме: иначе серия по ленте запрещена. */
  const tokenSessionNow = computed(() => deps.tokenSession());

  /** Спросить подтверждение перед «Заменить все N». */
  function askReplaceAll(): void {
    if (!tokenSessionNow.value) return;
    if (series.total.value < 2) return;
    pendingReplaceAllCount.value = series.total.value;
    pendingReplaceAll.value = true;
  }

  function cancelReplaceAll(): void {
    pendingReplaceAll.value = false;
    pendingReplaceAllCount.value = 0;
  }

  /**
   * Заменить все вхождения фрагмента в черновике, запомнив исходные формы.
   *
   * Идём с конца, чтобы позиции ещё не заменённых вхождений не сдвигались,
   * и запоминаем форму каждого — снятие токенизации вернёт текст как был.
   */
  function replaceDraftOccurrences(
    needle: string,
    name: string,
    options: { caseSensitive?: boolean } = {},
  ): number {
    const hits = findOccurrences(deps.draft.value, needle, options);
    if (hits.length === 0) return 0;
    let text = deps.draft.value;
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const hit: Occurrence = hits[i];
      rememberForm(deps.tokenForms, text, name, hit.start, text.slice(hit.start, hit.end));
      text = replaceSpan(text, hit.start, hit.end, formatToken(name));
    }
    deps.draft.value = text;
    return hits.length;
  }

  /** Заменить текущее вхождение и перейти к следующему. */
  async function replaceCurrentOccurrence(): Promise<void> {
    if (!series.ensure()) return;
    const target = series.current.value;
    const name = series.token.value;
    if (!target || !name) return;
    const insert = formatToken(name);
    if (target.scope === "draft") {
      // Исходная форма — чтобы снятие токенизации вернуло текст как был.
      rememberForm(
        deps.tokenForms,
        deps.draft.value,
        name,
        target.start,
        deps.draft.value.slice(target.start, target.end),
      );
      deps.draft.value = replaceSpan(deps.draft.value, target.start, target.end, insert);
      deps.clearSelection();
      await nextTick();
      if (series.refresh(series.index.value) === 0) series.finish();
      return;
    }
    const message = deps.messages.value.find((item) => item.id === target.messageId);
    if (!message) return;
    const updated = await deps.editMessage(
      message.id,
      replaceSpan(message.content, target.start, target.end, insert),
    );
    if (!updated) return;
    if (series.refresh(series.index.value) === 0) series.finish();
  }

  /** «Заменить все N»: поле ввода и ответы агента разом. */
  async function replaceAllOccurrences(): Promise<void> {
    cancelReplaceAll();
    if (!tokenSessionNow.value) return;
    if (!series.ensure()) return;
    const name = series.token.value;
    const needle = series.needle.value;
    if (!name || !needle) return;
    const insert = formatToken(name);
    const findOptions = { caseSensitive: series.caseSensitive.value };
    let replaced = 0;
    for (const message of deps.messages.value) {
      if ((message.kind && message.kind !== "text") || !message.content) continue;
      const result = replaceAllInText(message.content, needle, insert, findOptions);
      if (result.replaced === 0) continue;
      if (await deps.editMessage(message.id, result.text)) replaced += result.replaced;
    }
    const inDraft = replaceDraftOccurrences(needle, name, findOptions);
    if (inDraft > 0) replaced += inDraft;
    deps.clearSelection();
    series.finish();
    if (replaced > 0) deps.notice.value = deps.t("chat.tokens.replaced", { count: replaced });
  }

  /**
   * Клик по «галочке» в плашке.
   *
   * Одно вхождение — заменяем сразу, без вопроса: подтверждение нужно, когда
   * меняется несколько мест или значение уже было токеном в этом диалоге.
   * Несколько вхождений — серия замен, каждый шаг виден в тексте.
   */
  function onReplaceClick(): void {
    if (series.total.value > 1) void replaceCurrentOccurrence();
    else if (deps.selectionMatch()) void deps.applySelectionToken(deps.selectionMatch()!.name);
    else void replaceCurrentOccurrence();
  }

  /**
   * Токен поставлен, других вхождений нет — закрываем плашку сразу.
   *
   * Плашка нужна, чтобы заменить остальные вхождения; когда их нет, она
   * висела бы над полем без дела и закрывала текст.
   */
  function settleOccurrences(): void {
    if (series.total.value === 0) series.finish();
  }

  return {
    pendingReplaceAll,
    pendingReplaceAllCount,
    tokenSessionNow,
    askReplaceAll,
    cancelReplaceAll,
    replaceCurrentOccurrence,
    replaceAllOccurrences,
    replaceDraftOccurrences,
    onReplaceClick,
    settleOccurrences,
  };
}
