import { computed, nextTick, ref, type Ref } from "vue";
import { findOccurrences, stepIndex } from "@/lib/tokens/occurrences";
import type { TranslateFn } from "@/i18n/types";
import type { Message } from "@/storage/types";

/** Куда указывает текущее вхождение: поле ввода или сообщение ленты. */
export interface OccurrenceTarget {
  scope: "draft" | "message";
  messageId?: string;
  role?: Message["role"];
  start: number;
  end: number;
}

export interface OccurrenceDeps {
  /** Текст поля ввода — как он лежит в состоянии (с токенами). */
  draft: Ref<string>;
  /** Сообщения открытого диалога. */
  messages: Ref<Message[]>;
  /** В защищённом ли режиме диалог: в ленте заменяем только тогда. */
  tokenSession: () => boolean;
  /** Смещение в состоянии → смещение в видимом тексте поля. */
  visibleOffset: (offset: number) => number;
  composerEl: () => HTMLTextAreaElement | null;
  tokenEntryByName: (name: string) => { caseSensitive?: boolean } | undefined;
  t: TranslateFn;
  /** Выделение в поле: значение и имя токена для него (пусто — серии не будет). */
  selection: () => { text: string; name: string } | null;
  /** Подсветка выделения в поле — нужна, чтобы отличать свой выбор от системного. */
  onFinish?: () => void;
}

/** Серия замен вхождений: состояние, навигация и подсветка текущего. */
export function useOccurrences(deps: OccurrenceDeps) {
  const list = ref<OccurrenceTarget[]>([]);
  const index = ref(0);
  /** Значение, по которому идёт серия замен, и токен, которым заменяем. */
  const needle = ref("");
  const token = ref("");
  /** Сколько вхождений заменить нельзя: внутри токена, внутри слова, вне режима. */
  const blocked = ref({ token: 0, word: 0, mode: 0 });
  /** Подсвеченное сообщение ленты — чтобы было видно, какое вхождение меняем. */
  const messageId = ref("");
  /**
   * Учитывать регистр при поиске вхождений — свойство самого токена, а не
   * диалога и не серии замен: для одной записи «ВТБ» и «втб» — одно значение,
   * для другой — разные. По умолчанию выключено (регистр не важен).
   */
  const caseSensitive = computed(
    () => deps.tokenEntryByName(token.value)?.caseSensitive === true,
  );
  /** Выбор вхождения сделан программно: событие `select` не должно сбрасывать серию. */
  const picking = ref(false);

  const total = computed(() => list.value.length);
  const current = computed(() => list.value[index.value] ?? null);

  /** Что именно не заменяется и почему. */
  const blockedHint = computed(() => {
    const parts: string[] = [];
    if (blocked.value.mode > 0) parts.push(deps.t("chat.tokens.agentNeedsMode"));
    if (blocked.value.token > 0)
      parts.push(deps.t("chat.tokens.blockedToken", { count: blocked.value.token }));
    if (blocked.value.word > 0)
      parts.push(deps.t("chat.tokens.blockedWord", { count: blocked.value.word }));
    return parts.join(" · ");
  });

  /** Сколько раз значение встречается в поле и в текстовых сообщениях диалога. */
  function plainCount(value: string): number {
    const clean = value.trim();
    if (clean.length < 2) return 0;
    const options = { caseSensitive: false as const };
    let count = 0;
    for (const hit of findOccurrences(deps.draft.value, clean, options)) {
      if (!hit.blocked) count += 1;
    }
    if (!deps.tokenSession()) return count;
    for (const message of deps.messages.value) {
      if ((message.kind && message.kind !== "text") || !message.content) continue;
      for (const hit of findOccurrences(message.content, clean, options)) {
        if (!hit.blocked) count += 1;
      }
    }
    return count;
  }

  /** Все вхождения значения: поле ввода и текстовые сообщения открытого диалога. */
  function collect(value: string): {
    items: OccurrenceTarget[];
    blocked: { token: number; word: number; mode: number };
  } {
    const items: OccurrenceTarget[] = [];
    const blockedCount = { token: 0, word: 0, mode: 0 };
    const findOptions = { includeBlocked: true, caseSensitive: caseSensitive.value };
    for (const hit of findOccurrences(deps.draft.value, value, findOptions)) {
      if (hit.blocked) blockedCount[hit.blocked] += 1;
      else items.push({ scope: "draft", start: hit.start, end: hit.end });
    }
    // В ответах агента заменяем только в защищённом режиме: иначе в ленте
    // появился бы ⟦токен⟧, который диалог не расшифровывает.
    const tokenMode = deps.tokenSession();
    for (const message of deps.messages.value) {
      if ((message.kind && message.kind !== "text") || !message.content) continue;
      for (const hit of findOccurrences(message.content, value, findOptions)) {
        if (hit.blocked) blockedCount[hit.blocked] += 1;
        else if (!tokenMode) blockedCount.mode += 1;
        else
          items.push({
            scope: "message",
            messageId: message.id,
            role: message.role,
            start: hit.start,
            end: hit.end,
          });
      }
    }
    return { items, blocked: blockedCount };
  }

  /** Показать текущее вхождение в поле ввода или прокрутить к сообщению. */
  async function highlight(): Promise<void> {
    const target = current.value;
    if (!target) return;
    if (target.scope === "draft") {
      messageId.value = "";
      const area = deps.composerEl();
      if (!area) return;
      picking.value = true;
      area.focus();
      area.setSelectionRange(
        deps.visibleOffset(target.start),
        deps.visibleOffset(target.end),
      );
      window.setTimeout(() => {
        picking.value = false;
      }, 260);
      return;
    }
    messageId.value = target.messageId ?? "";
    await nextTick();
    const host = document.querySelector(
      `.chat-panel__message[data-message-id="${target.messageId}"]`,
    );
    host?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /** Пересчитать вхождения. `highlightNow` — показать текущее (после замены). */
  function refresh(next = 0, highlightNow = true): number {
    if (!needle.value) return 0;
    const found = collect(needle.value);
    list.value = found.items;
    blocked.value = found.blocked;
    index.value =
      found.items.length === 0 ? 0 : Math.min(Math.max(next, 0), found.items.length - 1);
    if (found.items.length === 0) {
      messageId.value = "";
      return 0;
    }
    if (highlightNow) void highlight();
    return found.items.length;
  }

  /** Серия началась: первое вхождение уже заменено токеном. */
  function start(value: string, name: string): void {
    needle.value = value;
    token.value = name;
    refresh(0);
  }

  /** Закрыть серию: плашка остаётся только у выделения. */
  function finish(): void {
    list.value = [];
    index.value = 0;
    needle.value = "";
    token.value = "";
    blocked.value = { token: 0, word: 0, mode: 0 };
    messageId.value = "";
    deps.onFinish?.();
  }

  /** Стрелки: по кругу от первого вхождения до последнего. */
  function step(delta: number): void {
    if (total.value === 0) return;
    index.value = stepIndex(index.value, total.value, delta);
    void highlight();
  }

  /** Серия начата кнопкой «Заменить все» — берём значение из выделения. */
  function ensure(): boolean {
    if (needle.value && token.value) return true;
    const picked = deps.selection();
    // Только существующая запись: подставлять ⟦имя⟧, которого нет в справочнике,
    // нельзя — агент получил бы токен без значения.
    if (!picked || !picked.text || !picked.name) return false;
    needle.value = picked.text;
    token.value = picked.name;
    if (list.value.length === 0) refresh(0, false);
    return true;
  }

  return {
    occurrenceList: list,
    occurrenceIndex: index,
    occurrenceNeedle: needle,
    occurrenceToken: token,
    occurrenceBlocked: blocked,
    occurrenceMessageId: messageId,
    occurrenceCaseSensitive: caseSensitive,
    occurrencePicking: picking,
    occurrenceTotal: total,
    occurrenceCurrent: current,
    occurrenceBlockedHint: blockedHint,
    plainOccurrenceCount: plainCount,
    collectOccurrences: collect,
    highlightOccurrence: highlight,
    refreshOccurrences: refresh,
    startOccurrences: start,
    finishOccurrences: finish,
    stepOccurrence: step,
    ensureOccurrenceState: ensure,
  };
}
