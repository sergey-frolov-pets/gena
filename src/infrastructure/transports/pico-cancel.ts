/**
 * Отмена идущего хода (кнопка «Стоп»): реестр активных ходов вкладки и
 * рукопожатие `cancel` с сервером.
 */

import { newId } from "@/shared/id";
import type { PicoFrame } from "./pico-connection";
import { cancelFrame } from "./pico-frames";
import type { CancelResult } from "./types";

/** Подтверждение `cancel` ждём недолго: локальный обрыв нужен всё равно. */
const CANCEL_ACK_MS = 2_500;

/**
 * Активные ходы текущей вкладки. По ним кнопка «Стоп» просит сервер
 * прекратить генерацию (`cancel`), иначе после закрытия сокета модель
 * продолжает считаться и жечь токены.
 */
interface ActiveTurn {
  key: string;
  cancel: () => Promise<CancelResult>;
}

const activeTurns = new Set<ActiveTurn>();

/** Адрес агента в одном виде: без хвостовых слэшей и регистра. */
function normaliseAddress(address: string): string {
  return address.trim().replace(/\/+$/, "").toLowerCase();
}

function turnKey(address: string, sessionId: string): string {
  return `${normaliseAddress(address)}|${sessionId}`;
}

/**
 * Попросить сервер остановить идущий ход в этой вкладке.
 * Нет активного соединения — отменять нечего (или ход уже кончился).
 */
export async function cancelPicoTurn(address: string, sessionId: string): Promise<CancelResult> {
  const key = turnKey(address, sessionId);
  const turn = [...activeTurns].find((item) => item.key === key);
  if (!turn) {
    return { accepted: false, reason: "no_active_turn" };
  }
  return turn.cancel();
}

export interface CancelLink {
  /** Ход идёт и соединение открыто: есть кому послать `cancel`. */
  canSend(): boolean;
  send(frame: PicoFrame): void;
}

/** Отмена одного хода: одна заявка на ход, повторный «Стоп» ждёт её же. */
export class TurnCancel {
  private registered: ActiveTurn | null = null;
  private request: Promise<CancelResult> | null = null;
  /** Заявка, на которую ещё не ответили. */
  private pending: { id: string; done: (result: CancelResult) => void } | null = null;

  constructor(private readonly link: CancelLink) {}

  /** Соединение открылось — ход можно найти и отменить. */
  register(address: string, sessionId: string): void {
    this.registered = { key: turnKey(address, sessionId), cancel: () => this.ask() };
    activeTurns.add(this.registered);
  }

  /** Подтверждение сервера; чужая заявка игнорируется. */
  acknowledge(requestId: string, result: CancelResult): void {
    if (this.pending?.id === requestId) {
      this.pending.done(result);
    }
  }

  /** Ход закончился: отменять больше нечего. */
  turnFinished(): void {
    if (this.registered) {
      activeTurns.delete(this.registered);
      this.registered = null;
    }
    this.pending?.done({ accepted: false, reason: "turn_finished" });
  }

  /** Отправить `cancel` серверу и подождать ответ (не дольше CANCEL_ACK_MS). */
  private ask(): Promise<CancelResult> {
    if (this.request) {
      return this.request;
    }
    if (!this.link.canSend()) {
      return Promise.resolve({ accepted: false, reason: "no_active_turn" });
    }
    const id = newId();
    this.request = new Promise<CancelResult>((resolve) => {
      const done = (result: CancelResult) => {
        this.pending = null;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => done({ accepted: false, reason: "timeout" }), CANCEL_ACK_MS);
      this.pending = { id, done };
    });
    try {
      this.link.send(cancelFrame(id));
    } catch {
      this.pending?.done({ accepted: false, reason: "send_failed" });
    }
    return this.request;
  }
}
