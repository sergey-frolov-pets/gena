/**
 * Транспорт `pico_ws` — WebSocket-канал Pico.
 *
 * Auth — subprotocol `token.<token>`; `session_id` — query-параметр при коннекте
 * (история не шлётся: сервер хранит контекст по session_id).
 *
 * Как сервер отдаёт ход (см. pkg/channels/pico в PicoClaw):
 * 1. `typing.start`;
 * 2. `message.create` с `placeholder: true` — заглушка «думаю…», это НЕ ответ;
 * 3. `message.create` с `kind: thought|tool_calls` — шаги хода;
 * 4. `typing.stop` — приходит ДО финального ответа (preSend гасит индикатор);
 * 5. `message.create` без `kind` — финальный ответ, дальше `message.update`
 *    с тем же `message_id`, пока идёт стриминг.
 *
 * Поэтому конец хода — не `typing.stop`, а тишина после финального сообщения:
 * стрим обновляет один и тот же ответ и сдвигает «тихий» таймер.
 *
 * Две тонкости, из-за которых раньше «писало про таймаут, а размышления шли»:
 * - при сбое модели сервер публикует служебную плашку («⏳ Модель не ответила
 *   вовремя…») обычным сообщением без `kind`, но ход продолжается на резервной
 *   модели. Такую плашку отдаём в `onNotice`, а не считаем ответом;
 * - `error`-кадр может прийти посреди живого хода — даём ему паузу и гасим,
 *   если после него пришли новые кадры.
 *
 * Части хода: `pico-turn.ts` (решения), `pico-frames.ts` (формат кадров),
 * `pico-timers.ts` (сроки), `pico-cancel.ts` («Стоп»), `pico-recovery.ts`
 * (переподключение и догон).
 *
 * `listen()` — подключение к сессии без отправки: сервер вещает кадры всем
 * соединениям сессии, поэтому после закрытия приложения ответ можно подобрать.
 */

import { PICO_CAPABILITIES } from "./capabilities";
import { cancelPicoTurn } from "./pico-cancel";
import type { PicoSocketCtor } from "./pico-connection";
import { runTurn } from "./pico-turn";
import type {
  AgentTransport,
  CancelRequest,
  CancelResult,
  TransportEvents,
  TransportReply,
  TransportRequest,
} from "./types";

export { cancelPicoTurn } from "./pico-cancel";
export { buildWsUrl } from "./pico-frames";

export function makePicoTransport(ctor?: PicoSocketCtor): AgentTransport {
  return {
    capabilities: PICO_CAPABILITIES,
    send(req: TransportRequest, ev: TransportEvents): Promise<TransportReply> {
      return runTurn(req, ev, true, ctor);
    },
    listen(req: TransportRequest, ev: TransportEvents): Promise<TransportReply> {
      return runTurn(req, ev, false, ctor);
    },
    cancel(req: CancelRequest): Promise<CancelResult> {
      return cancelPicoTurn(req.agent.address, req.sessionId);
    },
    dispose() {
      // Соединение открывается на каждый ход и закрывается по завершении.
    },
  };
}

export const picoTransport = makePicoTransport();
