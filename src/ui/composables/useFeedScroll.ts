/**
 * Прокрутка ленты и окно рендера.
 *
 * Два независимых состояния:
 * - `feedLimit` — сколько последних сообщений держим в DOM (длинный диалог
 *   на телефоне иначе подвисает), старое подгружается кнопкой «показать раньше»;
 * - `stickBottom` — читатель у нижней границы, новые сообщения можно подтягивать.
 *
 * Работает только с элементами: шаблон ленты остаётся в ChatView, здесь —
 * арифметика окна, стрелки прокрутки и «догнать низ».
 */
import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from "vue";
import { FEED_WINDOW } from "@/domain/turn/draft";
import type { Message } from "@/storage/types";

/** Ближе этого к низу — считаем, что читатель у нижней границы. */
const NEAR_BOTTOM_PX = 48;
/** Стрелка нужна, если листать есть куда хотя бы на столько. */
const JUMP_EDGE_PX = 8;

export interface FeedScrollDeps {
  /** Лента показанных сообщений (служебные вызовы уже отфильтрованы). */
  feed: ComputedRef<Message[]>;
  /** Открытый диалог: при смене окно снова последние сообщения. */
  activeSessionId: Ref<string | null>;
  /** Контейнер ленты (`.chat-panel__messages`). */
  scroller: Ref<HTMLElement | null>;
  /** Идёт ли живой ответ: он тоже занимает место в ленте. */
  live: () => boolean;
  /** Состав ленты: меняется — пробуем догнать низ. */
  feedSources: () => unknown;
  /** Хук после скролла — пересчёт плавающих подсказок в ChatView. */
  onScrolled?: () => void;
}

export function useFeedScroll(deps: FeedScrollDeps) {
  const feedLimit = ref(FEED_WINDOW);

  /** Последние `feedLimit` сообщений с их сквозными индексами. */
  const renderedFeed = computed(() => {
    const list = deps.feed.value;
    const start = Math.max(0, list.length - feedLimit.value);
    return list.slice(start).map((message, i) => ({ message, index: start + i }));
  });

  /** Сколько сообщений скрыто над окном рендера. */
  const hiddenCount = computed(() => Math.max(0, deps.feed.value.length - feedLimit.value));

  function showEarlier(): void {
    feedLimit.value += FEED_WINDOW;
  }

  // Переключились на другой диалог — окно снова последние сообщения.
  watch(deps.activeSessionId, () => {
    feedLimit.value = FEED_WINDOW;
  });

  /** Пользователь у нижней границы диалога — новые сообщения можно подтягивать. */
  const stickBottom = ref(true);

  function nearBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }

  /* ── Стрелки прокрутки: видны везде, где есть куда листать ────────────── */

  const canJumpTop = ref(false);
  const canJumpEnd = ref(false);
  const jumpVisible = computed(() => canJumpTop.value || canJumpEnd.value);

  function updateJumpHints(): void {
    const el = deps.scroller.value;
    if (!el) {
      canJumpTop.value = false;
      canJumpEnd.value = false;
      return;
    }
    canJumpTop.value = el.scrollTop > JUMP_EDGE_PX;
    canJumpEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight > JUMP_EDGE_PX;
  }

  function jumpToTop(): void {
    const el = deps.scroller.value;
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

  // Лента меняется (новые сообщения, стрим, «показать раньше») — пересчитываем
  // доступные направления, даже если читатель не у нижней границы.
  watch(
    () => renderedFeed.value.length + hiddenCount.value + (deps.live() ? 1 : 0),
    () => {
      void nextTick(updateJumpHints);
    },
    { flush: "post" },
  );

  function onScroll(): void {
    const el = deps.scroller.value;
    if (!el) return;
    stickBottom.value = nearBottom(el);
    updateJumpHints();
    deps.onScrolled?.();
  }

  async function scrollToBottom(force = false): Promise<void> {
    if (force) stickBottom.value = true;
    await nextTick();
    const el = deps.scroller.value;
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
      const el = deps.scroller.value;
      if (!el || !stickBottom.value) return;
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => {
        const next = deps.scroller.value;
        if (next && stickBottom.value) next.scrollTop = next.scrollHeight;
        updateJumpHints();
      });
    }, 16);
  }

  // Появление сообщений и стрим подтягиваем только если читатель у нижней границы.
  watch(deps.feedSources, () => settleToBottom(), { flush: "post" });

  /** Читатель сам выбрал конец диалога (смена сессии, открытие чата). */
  function pinToBottom(): void {
    stickBottom.value = true;
  }

  return {
    feedLimit,
    renderedFeed,
    hiddenCount,
    showEarlier,
    stickBottom,
    pinToBottom,
    canJumpTop,
    canJumpEnd,
    jumpVisible,
    updateJumpHints,
    jumpToTop,
    jumpToEnd,
    onScroll,
    scrollToBottom,
    settleToBottom,
  };
}
