/**
 * Что делать с ошибкой хода.
 *
 * Раньше это правило жило одной ветвистой лесенкой внутри `exchange()`:
 * код ошибки, «нажали стоп», «есть ли право на повтор» — и всё это вперемешку
 * с обновлением интерфейса. Здесь оно чистое и проверяется тестами, а вью
 * только рисует по готовому решению.
 */

/** Код ошибки транспорта: сокет или сеть, а не смысл ответа. */
const RETRYABLE_CODES = new Set(["network", "ws_closed", "ws_timeout", "ws_connect", "turn_lost"]);

export interface FailureContext {
  /** Запрос оборван кнопкой «Стоп» или закрытием диалога. */
  aborted: boolean;
  /** Пользователь нажал «Стоп» — это не ошибка. */
  stoppedByUser: boolean;
  /** Повторять реплику разрешено (не второй круг после `turn_lost`). */
  allowResend: boolean;
}

export type FailureAction =
  /** Ход потерян на сервере: отправить текст заново. */
  | "resend"
  /** Нажали «Стоп»: статусная строка, ошибки нет. */
  | "stopped"
  /** Связь оборвалась: статус, ход догонится сам. */
  | "link_lost"
  /** Настоящая ошибка: показать описание. */
  | "error";

export interface FailureVerdict {
  /** Ход стоит помнить: при обрыве связи его догоняем при следующем открытии. */
  keepPending: boolean;
  action: FailureAction;
}

export function classifyFailure(error: unknown, context: FailureContext): FailureVerdict {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const retryable =
    !context.aborted && typeof code === "string" && RETRYABLE_CODES.has(code);

  if (code === "turn_lost" && context.allowResend && !context.aborted) {
    // Сервер ход не начинал (сокет умер сразу после отправки) — повторяем.
    return { keepPending: true, action: "resend" };
  }
  if (context.stoppedByUser) {
    // «Стоп»: ход прекращён намеренно — это не ошибка, а сообщение-статус.
    return { keepPending: retryable, action: "stopped" };
  }
  if (retryable && code !== "ws_timeout") {
    // Обрыв связи — не ошибка пользователя. Строка статуса вместо красной
    // плашки, ход догоняется сам, как только связь вернётся.
    return { keepPending: true, action: "link_lost" };
  }
  if (retryable) {
    // `ws_timeout` — сервер молчал весь отведённый срок: молчим и мы,
    // но ход оставляем, чтобы догнать позже.
    return { keepPending: true, action: "error" };
  }
  return { keepPending: false, action: "error" };
}
