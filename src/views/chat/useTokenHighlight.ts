/**
 * Текст с подсветкой: формы написанного, находки щита и спаны для подложки.
 *
 * Здесь живёт всё, что превращает сохранённый текст в то, что человек видит:
 * исходная форма каждого токена, отказанные замены, кандидаты щита ПД и слои
 * подсветки поля ввода. Ничего не читает напрямую из сессии — зависимости
 * приходят геттерами, поэтому модуль не зависит от порядка объявлений
 * в `ChatView`.
 */
import { computed, ref } from "vue";
import { formLookup, type FormStore } from "@/lib/tokens/forms";
import { highlightSegments, markChatHtml, segmentsText, type MarkSpan } from "@/lib/tokens/highlight";
import { restoreValuesWithCase } from "@/lib/tokens/context-case";
import { shownTokenValue, visibleText } from "@/lib/tokens/display";
import { findOfferSpans } from "@/domain/token/substitute";
import { withDeclensions } from "@/lib/tokens/morph/service";
import type { TokenEntry } from "@/lib/tokens/registry";
import type { Session } from "@/domain/session";

export interface TokenHighlightDeps {
  /** Активный диалог; `undefined` на экране «Новый диалог». */
  session: () => Session | undefined;
  /** Черновик поля ввода — всегда в токенах. */
  draft: () => string;
  /** Поле показывает значения (а не токены). */
  displayValues: () => boolean;
  /** Записи справочника, видимые текущему диалогу. */
  entries: () => TokenEntry[];
  /** Текст, на котором щит искал ПД. */
  privacyText: () => string;
  /** Находки щита: origin/status красят manual/ignored. */
  privacyFindings: () => readonly {
    start: number;
    end: number;
    origin?: "auto" | "manual";
    status?: "open" | "ignored" | "tokenized";
  }[];
  isTokenSession: (session?: Session | null) => boolean;
  displayContent: (text: string, messageId?: string) => string;
  tokenEntryByName: (name: string) => TokenEntry | undefined;
  dialogTokenLookup: (name: string) => string | undefined;
  isAutoToken: (name: string) => boolean;
  isSharedToken: (name: string) => boolean;
}

export function useTokenHighlight(deps: TokenHighlightDeps) {
  /**
   * Написания, которые человек выбрал для вхождения в сообщении.
   * Ключ — id сообщения, внутри «имя#номер» → строка.
   */
  const messageForms = ref<Record<string, Record<string, string>>>({});

  /** Лента с подсветкой: красным — токен, жёлтым — значение, которое можно заменить. */
  function markedContent(text: string, messageId: string): string {
    if (!deps.isTokenSession(deps.session())) return deps.displayContent(text, messageId);
    const offers = findOfferSpans(text, declinedEntries.value);
    return markChatHtml(
      text,
      deps.displayValues(),
      (raw, name, index) => {
        const chosen = messageForms.value[messageId]?.[`${name.toLocaleLowerCase()}#${index}`];
        if (chosen && chosen.trim()) return chosen;
        return restoreValuesWithCase(raw, deps.dialogTokenLookup);
      },
      offers,
      deps.isAutoToken,
      deps.isSharedToken,
    );
  }

  /**
   * Исходная форма каждого токена: «вклада ВТБ» → ⟦вклад⟧.
   *
   * Снимаем токенизацию — возвращаем ровно то, что человек написал, а не канон
   * справочника. Живёт в памяти экрана: на диск значения не попадают.
   */
  const tokenForms: FormStore = new Map<string, string>();
  /** Map сам по себе не реактивен: без этого подсветка не видит смену написания. */
  const formRevision = ref(0);
  function touchForms(): void {
    formRevision.value += 1;
  }

  /** Все написания записи: значение и варианты, без падежей словаря. */
  function spellingsOf(name: string): string[] {
    const entry = deps.tokenEntryByName(name);
    if (!entry) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of [entry.value, ...(entry.variants ?? [])]) {
      const text = String(item ?? "").trim();
      const key = text.toLocaleLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      list.push(text);
    }
    return list;
  }

  /** Записи с падежами: облачко и подсветка видят те же формы, что и отправка. */
  const declinedEntries = computed(() => withDeclensions(deps.entries()));

  /**
   * Отказ от замены: эту написанную форму больше не подсвечиваем и не предлагаем,
   * пока открыт экран. Другие формы той же записи остаются.
   */
  const refusedOffers = ref<string[]>([]);

  function offerKey(text: string): string {
    return text.trim().toLocaleLowerCase();
  }

  const offerSpans = computed(() => {
    if (!deps.isTokenSession(deps.session())) return [];
    const refused = new Set(refusedOffers.value);
    const draft = deps.draft();
    return findOfferSpans(draft, declinedEntries.value).filter(
      (span) => !refused.has(offerKey(draft.slice(span.start, span.end))),
    );
  });

  /**
   * Находки щита ПД ещё открытым текстом: решение не принято, поэтому подсветка
   * отдельная — человек видит, что именно предлагают скрыть.
   */
  const candidateSpans = computed<MarkSpan[]>(() => {
    // Находки живут на тексте, который сканировали. Человек продолжил печатать —
    // позиции сдвинулись, и подсветка попала бы на чужие слова: до свежего
    // результата кандидатов нет, панель всё равно ждёт новый скан.
    if (deps.privacyText() !== deps.draft()) return [];
    return deps.privacyFindings().map((finding) => ({
      start: finding.start,
      end: finding.end,
      kind: "candidate" as const,
      manual: finding.origin === "manual",
      ignored: finding.status === "ignored",
    }));
  });

  /** Всё, что подсвечиваем вторым слоем: значения справочника и находки щита. */
  const markSpans = computed<MarkSpan[]>(() => {
    const candidates = candidateSpans.value;
    // Offer не должен перекрывать кандидата: иначе цвет мигает и края «плывут».
    const offers = offerSpans.value
      .filter(
        (span) =>
          !candidates.some(
            (hit) => span.start < hit.end && hit.start < span.end,
          ),
      )
      .map((span) => ({
        start: span.start,
        end: span.end,
        kind: "offer" as const,
        name: span.name,
      }));
    return [...offers, ...candidates];
  });

  /**
   * Подложка поля ввода: какие слова в нём — токены.
   *
   * У textarea нельзя покрасить часть текста, поэтому под полем лежит слой с тем
   * же шрифтом и переносами; он рисует фон под ⟦токенами⟧ (в режиме значений —
   * под их расшифровкой). Без этого в поле всё выглядит одинаково, и человек
   * не видит, где кончается текст и начинается защищённое значение.
   */
  const highlightParts = computed(() => {
    formRevision.value;
    if (!deps.isTokenSession(deps.session())) return [];
    // Тот же restore, что у textarea (`visibleText` / `shownTokenValue`):
    // иначе подложка и глифы расходятся по длине и переносятся в разных местах.
    const forms = formLookup(tokenForms);
    return highlightSegments(
      deps.draft(),
      deps.displayValues(),
      (raw, name, index) => shownTokenValue(raw, name, index, forms, deps.dialogTokenLookup),
      markSpans.value,
      deps.isAutoToken,
      deps.isSharedToken,
    );
  });

  /** Инвариант: сумма кусков подсветки = видимый текст поля. */
  function highlightMatchesField(): boolean {
    if (!deps.isTokenSession(deps.session())) return true;
    const shown = visibleText(
      deps.draft(),
      deps.displayValues(),
      formLookup(tokenForms),
      deps.dialogTokenLookup,
    );
    return segmentsText(highlightParts.value) === shown;
  }

  return {
    messageForms,
    markedContent,
    tokenForms,
    formRevision,
    touchForms,
    spellingsOf,
    declinedEntries,
    refusedOffers,
    offerKey,
    offerSpans,
    candidateSpans,
    markSpans,
    highlightParts,
    highlightMatchesField,
  };
}
