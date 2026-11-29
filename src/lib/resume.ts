/**
 * Незавершённый ход: приложение закрыли, ответ не пришёл.
 *
 * Сервер Pico histórico не отдаёт (контекст живёт по `session_id`), поэтому
 * «догон» — это повторная отправка того же текста при следующем открытии
 * диалога. Чтобы не дублировать уже полученный ответ, перед повтором
 * проверяем историю: после реплики пользователя не должно быть ответа.
 */

import type { Message } from "@/storage/types";

export interface PendingTurn {
  /** Диалог, в котором ход не завершился. */
  sessionId: string;
  /** Текст отправленной реплики (без вложений — их в localStorage не кладём). */
  text: string;
  /** Когда отправляли (мс). */
  at: number;
}

/** Старше этого срока ход не догоняем — скорее всего, он уже неактуален. */
export const PENDING_TTL_MS = 45 * 60_000;

/** Ход ещё свежий и его имеет смысл повторять. */
export function isPendingFresh(pending: PendingTurn, now: number): boolean {
  if (!Number.isFinite(pending.at) || pending.at <= 0) return false;
  const age = now - pending.at;
  return age >= 0 && age < PENDING_TTL_MS;
}

function isFinalText(message: Message): boolean {
  return message.kind === undefined || message.kind === "text";
}

/**
 * Есть ли после реплики настоящий ответ.
 *
 * `shouldResume` требует найти текст реплики в истории: без него повторять
 * реплику нельзя (получится дубль в контексте модели). Но и терять ответ
 * незачем — сервер копит кадры сессии, поэтому достаточно проверить по
 * времени, не лёг ли ответ после отправки.
 */
export function hasAnswerSince(messages: readonly Message[], since: number): boolean {
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      isFinalText(message) &&
      Number.isFinite(message.createdAt) &&
      message.createdAt >= since - ANSWER_MARGIN_MS,
  );
}

/** Ответ мог лечь в историю чуть раньше отметки отправки — часы телефона. */
const ANSWER_MARGIN_MS = 2_000;

/**
 * Нужно ли догонять ход: реплика есть в истории, ответа после неё нет,
 * ход не старше TTL. Текст сравниваем с точностью до пробелов по краям.
 */
export function shouldResume(
  messages: readonly Message[],
  pending: PendingTurn,
  now: number,
): boolean {
  if (!isPendingFresh(pending, now)) return false;
  const text = pending.text.trim();
  if (!text) return false;

  let userIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.role === "user" && isFinalText(message) && message.content.trim() === text) {
      userIndex = i;
      break;
    }
  }
  if (userIndex < 0) return false;

  return !messages
    .slice(userIndex + 1)
    .some((message) => message.role === "assistant" && isFinalText(message));
}

/**
 * Что делать с незавершённым ходом при открытии диалога.
 *
 * Решение чистое и без сети: вью только читает историю и исполняет план.
 * - `skip`              — хода нет, он протух или текста не осталось;
 * - `answered`          — ответ уже в истории, забыть;
 * - `listen`            — послушать сессию, но не повторять (реплики нет в истории);
 * - `listen_and_resend` — послушать, нет ответа — повторить тот же текст.
 */
export type ResumePlan = "skip" | "answered" | "listen" | "listen_and_resend";

export function planResume(
  messages: readonly Message[],
  pending: PendingTurn | null,
  now: number,
): ResumePlan {
  if (!pending || !isPendingFresh(pending, now)) return "skip";
  if (hasAnswerSince(messages, pending.at)) return "answered";
  return shouldResume(messages, pending, now) ? "listen_and_resend" : "listen";
}
