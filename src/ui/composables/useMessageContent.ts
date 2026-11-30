import type { Ref } from "vue";
import type { Session } from "@/storage/types";
import type { TokenEntry } from "@/lib/tokens/registry";
import type { OfferSpan, TokenSource } from "@/domain/token/substitute";
import type { MarkSpan } from "@/lib/tokens/highlight";

/** Что показу/озвучке ленты нужно знать о внешнем мире ChatView. */
export interface MessageContentDeps {
  activeSession: () => Session | undefined;
  isTokenSession: (session?: Session | null) => boolean;
  /** Показывать значения вместо ⟦токенов⟧. */
  viewValues: () => boolean;
  /** Написания, выбранные человеком: id сообщения → «имя#номер» → строка. */
  messageForms: Ref<Record<string, Record<string, string>>>;
  /** Записи диалога со склонениями. */
  declinedEntries: () => TokenEntry[];
  dialogTokenLookup: (name: string) => string | undefined;
  entriesForSession: (id: string | null) => TokenEntry[];
  isAutoToken: (name: string) => boolean;
  replaceValues: (
    text: string,
    onHit?: (hit: { name: string; form: string }) => void,
    entries?: readonly TokenEntry[],
  ) => { text: string };
  restoreValuesWithCase: (text: string, lookup?: (name: string) => string | undefined) => string;
  visibleText: (
    tokenText: string,
    showValues: boolean,
    formFor?: (name: string, index: number) => string | null,
    lookup?: (name: string) => string | undefined,
  ) => string;
  findOfferSpans: (text: string, entries: readonly TokenSource[]) => OfferSpan[];
  markChatHtml: (
    tokenText: string,
    showValues: boolean,
    restore: (raw: string, name: string, index: number) => string,
    spans?: readonly MarkSpan[],
    isAuto?: (name: string) => boolean,
  ) => string;
}

/** Текст истории, ленты и озвучки при защищённом режиме. */
export function useMessageContent(deps: MessageContentDeps) {
  const {
    activeSession,
    isTokenSession,
    viewValues,
    messageForms,
    declinedEntries,
    dialogTokenLookup,
    entriesForSession,
    isAutoToken,
    replaceValues,
    restoreValuesWithCase,
    visibleText,
    findOfferSpans,
    markChatHtml,
  } = deps;

  /** Текст для истории: в защищённом режиме значения записываются токенами. */
  function storedContent(text: string, session?: Session | null): string {
    if (!isTokenSession(session)) return text;
    // В историю диалога попадают только его токены и общие. Чужое значение
    // остаётся текстом: агенту его всё равно закроет forAgent при отправке.
    return replaceValues(text, undefined, entriesForSession(session?.id ?? null)).text;
  }

  /**
   * Что озвучивать. В защищённом режиме при показанных значениях голос читает
   * их, а не имена ⟦токенов⟧ — ту же строку, что человек видит в ленте.
   */
  function spokenContent(text: string, messageId = ""): string {
    if (!isTokenSession(activeSession()) || !viewValues()) return text;
    return displayContent(text, messageId);
  }

  /** Что человек видит в ленте: значения (по умолчанию) или токены. */
  function displayContent(text: string, messageId = ""): string {
    // В ленте исходной формы под рукой нет — подбираем падеж по предлогу
    // перед токеном: «о ⟦вклад⟧» → «о вкладе», а не «о вклад».
    // Выбранное в облачке написание важнее падежа: человек явно его поставил.
    if (!viewValues()) return text;
    const bag = messageForms.value[messageId];
    if (!bag) return restoreValuesWithCase(text, dialogTokenLookup);
    return visibleText(
      text,
      true,
      (name, index) => {
        const chosen = bag[`${name.toLocaleLowerCase()}#${index}`];
        return chosen && chosen.trim()
          ? chosen
          : restoreValuesWithCase(`⟦${name}⟧`, dialogTokenLookup);
      },
      dialogTokenLookup,
    );
  }

  /** Лента с подсветкой: красным — токен, жёлтым — значение, которое можно заменить. */
  function markedContent(text: string, messageId: string): string {
    if (!isTokenSession(activeSession())) return displayContent(text, messageId);
    const offers = findOfferSpans(text, declinedEntries());
    return markChatHtml(
      text,
      viewValues(),
      (raw, name, index) => {
        const chosen = messageForms.value[messageId]?.[`${name.toLocaleLowerCase()}#${index}`];
        if (chosen && chosen.trim()) return chosen;
        return restoreValuesWithCase(raw, dialogTokenLookup);
      },
      offers,
      isAutoToken,
    );
  }

  return { storedContent, spokenContent, displayContent, markedContent };
}
