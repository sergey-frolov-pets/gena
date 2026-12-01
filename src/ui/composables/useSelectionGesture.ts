/**
 * Жест по выделению: палец на поле, отложенные проверки, закрытие облачков.
 *
 * Выделение в WebView двигается ещё какое-то время после отпускания пальца,
 * а событие `select` приходит не везде и не всегда вовремя. Здесь живёт
 * только механика жеста и таймеров; что именно считать выделением, решает
 * `onSelect` — он приходит снаружи, поэтому модуль ничего не знает о токенах
 * и не зависит от порядка объявлений в `ChatView`.
 */
export interface SelectionGestureDeps {
  /** Поле ввода: по нему видно, есть ли живое выделение. */
  composerEl: () => HTMLTextAreaElement | null;
  /** Замер высоты на мгновение обнуляет выделение — событие select в этот момент врёт. */
  measuring: () => boolean;
  /** Разобрать текущее выделение в поле. */
  onSelect: () => void;
  /** Выделение в ленте сообщений. */
  onFeedSelect: () => void;
  /** Спрятать облачко в поле ввода, не трогая текст. */
  closeFieldPick: () => void;
  /** Спрятать облачко в ленте. */
  closeChatPick: () => void;
  /** Сбросить плашку под полем. */
  clearSelection: () => void;
  /** Сбросить выделение в ленте. */
  clearFeedSelection: () => void;
  /** Закрыть серию замен значения. */
  finishOccurrences: () => void;
  /** Отпускание пальца в поле: короткая пауза перед отправкой голосом. */
  holdVoiceSend: () => void;
}

export function useSelectionGesture(deps: SelectionGestureDeps) {
  /** Палец ещё на поле: пустое выделение в начале жеста — не тап и не сброс плашки. */
  let pointerDown = false;

  /** Жест идёт прямо сейчас (нужно разбору выделения, чтобы не сбрасывать плашку). */
  function isPointerDown(): boolean {
    return pointerDown;
  }

  /**
   * В поле реально что-то выделено.
   *
   * Плашка живёт на смещениях в черновике, а не на живом выделении: после
   * программной вставки токена поле перерисовывается и выделение пропадает,
   * хотя действовать ещё есть над чем. Поэтому при вводе смотрим и на поле.
   *
   * `selectionEnd` есть только у полей ввода: у `HTMLInputElement` и
   * `HTMLTextAreaElement` он обязательный, проверка нужна ради моков в тестах.
   */
  function hasComposerSelection(): boolean {
    const el = deps.composerEl();
    if (!el) return false;
    return (el.selectionEnd ?? 0) > (el.selectionStart ?? 0);
  }

  function onPointerDown(): void {
    pointerDown = true;
    deps.holdVoiceSend();
  }

  function onPointerUp(): void {
    pointerDown = false;
    release();
  }

  /**
   * Выделение с задержкой: на телефоне маркеры двигаются после pointerup,
   * а событие select приходит не во всех WebView.
   *
   * Задержка короткая: человек ждёт плашку сразу после того, как отпустил
   * палец. Ошибка в 120 мс превращалась в «облачко появилось не всегда» —
   * следующее событие сбрасывало таймер, а последнее приходило уже без
   * выделения.
   */
  let soonTimer = 0;

  function selectSoon(): void {
    window.clearTimeout(soonTimer);
    soonTimer = window.setTimeout(deps.onSelect, 40);
  }

  /**
   * Второй шанс: маркеры двигаются ещё какое-то время после отпускания
   * пальца. Через 180 мс перечитываем выделение один раз — без этого плашка
   * иногда не появлялась вовсе.
   */
  let laterTimer = 0;

  function selectLater(): void {
    window.clearTimeout(laterTimer);
    laterTimer = window.setTimeout(deps.onSelect, 180);
  }

  /** Любое отпускание в поле: короткая проверка и одна отложенная. */
  function release(): void {
    selectSoon();
    selectLater();
  }

  /** Спрятать оба облачка, не меняя текст: Esc и клик мимо. */
  function hidePicks(): void {
    deps.closeFieldPick();
    deps.closeChatPick();
  }

  /** Перетаскивание выделения мышью/пальцем: поле ввода или лента сообщений. */
  function onDocSelectionChange(): void {
    if (deps.measuring()) return;
    const el = deps.composerEl();
    if (el && document.activeElement === el) {
      selectSoon();
      return;
    }
    deps.onFeedSelect();
  }

  /**
   * Закрыть плашки и серию замен.
   *
   * Плашка под полем бывает про новое слово, про выделенный токен или про
   * серию замен — у всех трёх закрытие одно.
   */
  function dismiss(): void {
    deps.clearSelection();
    deps.clearFeedSelection();
    deps.finishOccurrences();
  }

  /** Снять таймеры при уходе со страницы: колбэк может прийти в разобранный компонент. */
  function dispose(): void {
    window.clearTimeout(soonTimer);
    window.clearTimeout(laterTimer);
    pointerDown = false;
  }

  return {
    hasComposerSelection,
    isPointerDown,
    onPointerDown,
    onPointerUp,
    selectSoon,
    selectLater,
    release,
    hidePicks,
    onDocSelectionChange,
    dismiss,
    dispose,
  };
}
