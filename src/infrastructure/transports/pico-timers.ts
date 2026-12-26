/**
 * Таймеры одного хода Pico: когда считать ход законченным, зависшим или
 * оборванным. Решение по каждому сроку принимает владелец (`TurnTimerHandlers`).
 */

import { pageHidden } from "./pico-page";

/** Тишина после финального сообщения — считаем ход законченным. */
const QUIET_MS = 1_500;
/** Пауза после `error`-кадра: ход может продолжиться на резервной модели. */
const ERROR_GRACE_MS = 3_000;
/**
 * После служебной плашки ждём настоящий ответ.
 *
 * Плашка значит «модель не ответила вовремя, переключаюсь на резервную» —
 * резервная думает долго и может молчать несколько минут, поэтому тишина
 * считается обрывом только через 10 минут (раньше было 2 — отсюда ложные
 * `ws_timeout`, когда задача на самом деле продолжалась).
 */
const NOTICE_IDLE_MS = 10 * 60_000;
/** Ни одного кадра столько времени — агент завис (долгие инструменты шлют шаги). */
const IDLE_TIMEOUT_MS = 15 * 60_000;
/** Абсолютный потолок одного хода, чтобы очередь не встала навсегда. */
const HARD_TIMEOUT_MS = 45 * 60_000;
/**
 * Прикладной ping: раз в 25 с спрашиваем сервер «ты жив?».
 *
 * Нужен, чтобы мёртвое соединение (например, телефон ушёл в спящую сеть)
 * обнаруживалось за ~минуту, а не за 15 минут тишины. Сервер отвечает `pong`
 * тем же `id` (см. `pkg/channels/pico` в PicoClaw).
 */
const PING_INTERVAL_MS = 25_000;
/** Столько тишины при отправленных ping считаем обрывом (три пропущенных pong). */
const PING_SILENCE_MS = 75_000;

export interface TurnTimerHandlers {
  /** После финального сообщения стало тихо. */
  onQuiet(): void;
  /** После `error`-кадра так ничего и не пришло. */
  onErrorGrace(): void;
  /** После служебной плашки так ничего и не пришло. */
  onNoticeIdle(): void;
  /** Агент молчит слишком долго. */
  onIdle(): void;
  /** Ход длится дольше потолка. */
  onHardLimit(): void;
  /** Соединение открыто, но на ping никто не отвечает. */
  onLinkSilent(): void;
  linkOpen(): boolean;
  ping(): void;
}

type Slot = "quiet" | "error" | "notice" | "idle" | "hard";

export class TurnTimers {
  private readonly slots = new Map<Slot, ReturnType<typeof setTimeout>>();
  private pings: ReturnType<typeof setInterval> | null = null;
  /** Когда последний раз приходил ЛЮБОЙ кадр (включая `pong`). */
  private lastFrameAt = Date.now();
  private stopped = false;

  constructor(private readonly on: TurnTimerHandlers) {}

  /** Связь подтверждена: пришёл кадр или соединение только что открылось. */
  linkAlive(): void {
    this.lastFrameAt = Date.now();
  }

  armQuiet(): void {
    this.arm("quiet", QUIET_MS, () => this.on.onQuiet());
  }

  armError(): void {
    this.arm("error", ERROR_GRACE_MS, () => this.on.onErrorGrace());
  }

  disarmError(): void {
    this.disarm("error");
  }

  armNotice(): void {
    this.armVisible("notice", NOTICE_IDLE_MS, () => this.on.onNoticeIdle());
  }

  disarmNotice(): void {
    this.disarm("notice");
  }

  armIdle(): void {
    this.armVisible("idle", IDLE_TIMEOUT_MS, () => this.on.onIdle());
  }

  armHard(): void {
    this.armVisible("hard", HARD_TIMEOUT_MS, () => this.on.onHardLimit());
  }

  /**
   * Прикладной ping: сервер отвечает `pong` с тем же `id`, поэтому тишина
   * дольше трёх интервалов — это мёртвое соединение, а не долгая работа.
   */
  startPings(): void {
    if (this.stopped || this.pings) {
      return;
    }
    this.pings = setInterval(() => {
      if (pageHidden()) {
        // В фоне таймеры придерживаются, а сеть у телефона может быть выключена:
        // тишина здесь ничего не доказывает, проверяем связь после возвращения.
        this.linkAlive();
        return;
      }
      if (!this.on.linkOpen()) {
        return;
      }
      if (Date.now() - this.lastFrameAt >= PING_SILENCE_MS) {
        this.on.onLinkSilent();
        return;
      }
      this.on.ping();
    }, PING_INTERVAL_MS);
  }

  /** Ход окончен: снять всё и больше ничего не заводить. */
  stop(): void {
    this.stopped = true;
    for (const timer of this.slots.values()) {
      clearTimeout(timer);
    }
    this.slots.clear();
    if (this.pings) {
      clearInterval(this.pings);
      this.pings = null;
    }
  }

  private arm(slot: Slot, ms: number, fire: () => void): void {
    this.disarm(slot);
    if (this.stopped) {
      return;
    }
    this.slots.set(
      slot,
      setTimeout(() => {
        this.slots.delete(slot);
        fire();
      }, ms),
    );
  }

  /**
   * Срок, который в фоне не истекает: вкладка спит, а работа агента на сервере
   * идёт, поэтому отсчёт начинается заново до возвращения.
   */
  private armVisible(slot: Slot, ms: number, fire: () => void): void {
    this.arm(slot, ms, () => {
      if (pageHidden()) {
        this.armVisible(slot, ms, fire);
        return;
      }
      fire();
    });
  }

  private disarm(slot: Slot): void {
    clearTimeout(this.slots.get(slot));
    this.slots.delete(slot);
  }
}
