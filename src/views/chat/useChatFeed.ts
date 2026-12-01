/**
 * Лента диалога: что и в каком объёме попадает в DOM, где стоит прокрутка
 * и когда новые сообщения подтягивают читателя вниз.
 *
 * Сюда переехали три связанные вещи, которые раньше жили в ChatView порознь:
 * окно рендера («показать раньше»), прилипание к низу и стрелки прокрутки.
 * Все они зависят от одного и того же элемента прокрутки, поэтому и живут вместе.
 */
import { computed, nextTick, ref, watch, type Ref } from "vue";
import { withoutToolCalls } from "@/domain/message-steps";
import { FEED_WINDOW } from "@/domain/turn/draft";
import type { Message } from "@/storage/types";

export interface ChatFeedDeps {
  /** Все сообщения диалога, включая вызовы инструментов. */
  messages: Ref<Message[]>;
  /** Открытый диалог: при смене окно рендера снова последние сообщения. */
  activeSessionId: Ref<string | null>;
  /** Текст текущего стрима — его появление тоже тянет ленту вниз. */
  streaming: Ref<string>;
  /** Агент печатает: индикатор добавляет высоты. */
  typing: Ref<boolean>;
  /** Сообщение, которое сейчас правится в поле ввода: из ленты убирается. */
  liftedId: () => string | undefined;
  /** Элемент прокрутки ленты. */
  messagesEl: Ref<HTMLElement | null>;
  /** Пересчитать положение плашки токена после скролла. */
  scheduleChatPickPlace: () => void;
}

/** Ближе этого к низу считаем, что читатель «в конце» (px). */
const NEAR_BOTTOM = 48;
/** Отступ, после которого стрелка прокрутки имеет смысл (px). */
const JUMP_SLACK = 8;

export function useChatFeed(deps: ChatFeedDeps) {
  const { messages, activeSessionId, streaming, typing, liftedId, messagesEl, scheduleChatPickPlace } = deps;

  /** Лента без вызовов инструментов и без сообщения, которое правится. */
  const feed = computed<Message[]>(() => {
    const lifted = liftedId();
    return withoutToolCalls(messages.value).filter((m) => m.id !== lifted);
  });

  /**
   * Сколько сообщений держим в DOM.
   *
   * Длинный диалог (сотни сообщений и мыслей) на телефоне иначе держит весь DOM
   * и подвисает при скролле и стриме. Старое подгружается кнопкой «показать раньше»,
   * индекс остаётся сквозной по `feed` — от него зависят блоки размышлений и длительности.
   */
  const feedLimit = ref(FEED_WINDOW);

  const renderedFeed = computed(() => {
    const list = feed.value;
    const start = Math.max(0, list.length - feedLimit.value);
    return list.slice(start).map((message, i) => ({ message, index: start + i }));
  });

  /** Сколько сообщений скрыто над окном рендера. */
  const hiddenCount = computed(() => Math.max(0, feed.value.length - feedLimit.value));

  function showEarlier(): void {
    feedLimit.value += FEED_WINDOW;
  }

  // Переключились на другой диалог — окно снова последние сообщения.
  watch(activeSessionId, () => {
    feedLimit.value = FEED_WINDOW;
  });

  /** Пользователь у нижней границы диалога — новые сообщения можно подтягивать. */
  const stickBottom = ref(true);

  function nearBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
  }

  /* ── Стрелки прокрутки: видны везде, где есть куда листать ────────────── */

  /** Есть ли куда листать вверх/вниз — иначе шеврон бесполезен. */
  const canJumpTop = ref(false);
  const canJumpEnd = ref(false);
  /** Шевроны нужны на любом экране: показываем, когда есть куда прокрутить. */
  const jumpVisible = computed(() => canJumpTop.value || canJumpEnd.value);

  function updateJumpHints(): void {
    const el = messagesEl.value;
    if (!el) {
      canJumpTop.value = false;
      canJumpEnd.value = false;
      return;
    }
    canJumpTop.value = el.scrollTop > JUMP_SLACK;
    canJumpEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_SLACK;
  }

  async function scrollToBottom(force = false): Promise<void> {
    if (force) stickBottom.value = true;
    await nextTick();
    const el = messagesEl.value;
    if (!el || !stickBottom.value) return;
    el.scrollTop = el.scrollHeight;
    stickBottom.value = true;
    updateJumpHints();
  }

  /**
   * Догнать низ после смены раскладки: клавиатура, шрифты, картинки,
   * раскрытые шаги, стрим. Планировщик — не чаще одного прохода за кадр,
   * чтобы поток сообщений не запускал десятки циклов за секунду.
   */
  let settleQueued = false;

  function settleToBottom(): void {
    if (settleQueued) return;
    settleQueued = true;
    window.setTimeout(() => {
      settleQueued = false;
      const el = messagesEl.value;
      if (!el || !stickBottom.value) return;
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => {
        const next = messagesEl.value;
        if (next && stickBottom.value) next.scrollTop = next.scrollHeight;
        updateJumpHints();
      });
    }, 16);
  }

  function jumpToTop(): void {
    const el = messagesEl.value;
    if (!el) return;
    // Наверх ушли осознанно: новые сообщения больше не тянут читателя вниз.
    stickBottom.value = false;
    el.scrollTop = 0;
    updateJumpHints();
  }

  async function jumpToEnd(): Promise<void> {
    await scrollToBottom(true);
    updateJumpHints();
  }

  function onMessagesScroll(): void {
    const el = messagesEl.value;
    if (!el) return;
    stickBottom.value = nearBottom(el);
    updateJumpHints();
    scheduleChatPickPlace();
  }

  // Лента меняется (новые сообщения, стрим, «показать раньше») — пересчитываем
  // доступные направления, даже если читатель не у нижней границы.
  watch(
    () => renderedFeed.value.length + hiddenCount.value + (streaming.value ? 1 : 0),
    () => {
      void nextTick(updateJumpHints);
    },
    { flush: "post" },
  );

  // Появление сообщений и стрим подтягиваем только если читатель у нижней границы.
  watch([messages, streaming, typing], () => settleToBottom(), { flush: "post" });

  return {
    feed,
    renderedFeed,
    feedLimit,
    hiddenCount,
    showEarlier,
    stickBottom,
    nearBottom,
    canJumpTop,
    canJumpEnd,
    jumpVisible,
    updateJumpHints,
    jumpToTop,
    jumpToEnd,
    onMessagesScroll,
    scrollToBottom,
    settleToBottom,
  };
}
