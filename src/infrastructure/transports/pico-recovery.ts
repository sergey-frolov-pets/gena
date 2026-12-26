/**
 * Молчаливое восстановление связи Pico посреди хода.
 *
 * Потеря WebSocket посреди хода — почти всегда не ошибка, а фон: мобильный
 * браузер закрывает сокет при сворачивании вкладки и блокировке экрана.
 * Сервер копит кадры хода (200 кадров / 2 МБ, 6 ч), поэтому после
 * переподключения пропущенное добирается кадром `turn.resume`.
 */

import { idleTurn, stepTurn, type TurnState } from "@/domain/turn/machine";
import type { PicoFrame } from "./pico-connection";
import { resumeFrame } from "./pico-frames";
import { delay, pageHidden, whenVisible } from "./pico-page";

/** Паузы перед попытками молчаливого переподключения. */
const RECOVER_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000];
/** Сколько раз за один ход восстанавливаем связь (защита от «мигания»). */
const MAX_RECOVERIES = 6;
/** В фоне ждём возвращения на вкладку, прежде чем пробовать снова. */
const HIDDEN_WAIT_MS = 20_000;
/** Отступ назад при запросе пропущенных кадров: расхождение часов клиента и сервера. */
const RESUME_MARGIN_MS = 60_000;
/**
 * Переспрос «ход ещё идёт?» после переподключения.
 *
 * Сокет может умереть сразу после отправки реплики — сервер в этот момент ещё
 * не начал ход, и `turn.resume` честно отвечает `active: false`. Два переспроса
 * с паузой позволяют отличить «ход не начался» от «реплика потеряна».
 */
const RESUME_PROBE_MS = 6_000;
const RESUME_PROBES = 2;

/** Что восстановлению нужно от хода и его соединения. */
export interface RecoveryLink {
  /** Одна попытка подключения; отклоняется, если не вышло. */
  connect(): Promise<void>;
  /** Бросить сокет неудачной попытки. */
  drop(): void;
  isOpen(): boolean;
  send(frame: PicoFrame): void;
  /** Связь снова есть (вызывается до запроса пропущенных кадров). */
  onUp(): void;
  onState(state: "reconnecting" | "restored"): void;
  settled(): boolean;
}

export interface RecoveryTurn {
  clientTurnId: string;
  text: string;
  /** Пассивное ожидание (`listen`): реплику не отправляли. */
  passive: boolean;
  /** С какого момента пассивный слушатель просит кадры. */
  resumeSince?: number;
}

export class LinkRecovery {
  /** Сколько раз уже восстанавливали связь — потолок решает автомат хода. */
  private state: TurnState;
  /** Идущее переподключение (одно на ход). */
  private running: Promise<boolean> | null = null;
  /** Когда отправили реплику: с этого момента просим у сервера пропущенные кадры. */
  private sentAt = 0;
  /** Сколько раз переспросили сервер «ход идёт?» после пустого `turn.resume`. */
  private probes = 0;
  private probeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly turn: RecoveryTurn,
    private readonly link: RecoveryLink,
  ) {
    this.state = stepTurn(
      stepTurn(idleTurn(MAX_RECOVERIES), {
        type: "enqueue",
        clientTurnId: turn.clientTurnId,
        text: turn.text,
      }),
      { type: "start" },
    );
  }

  messageSent(): void {
    this.sentAt = Date.now();
  }

  /** Настоящий кадр от агента: связь работает — бюджет восстановлений свежий. */
  frameReceived(): void {
    this.state = { ...this.state, attempt: 0 };
  }

  /**
   * Переподключиться и попросить кадры с момента отправки реплики: сервер вещает
   * их всем соединениям сессии и копит в буфере. `false` — восстановиться не
   * удалось, ход падает ошибкой `ws_closed`.
   */
  run(): Promise<boolean> {
    if (this.running) {
      return this.running;
    }
    this.state = stepTurn(this.state, { type: "socketClosed" });
    if (this.state.phase === "failed") {
      return Promise.resolve(false);
    }
    this.link.onState("reconnecting");
    this.running = this.reconnect();
    return this.running;
  }

  /**
   * Переспросить чуть позже, идёт ли ход. `false` — переспросы кончились,
   * реплику надо считать потерянной.
   */
  probeAgain(): boolean {
    if (this.probes >= RESUME_PROBES) {
      return false;
    }
    this.probes += 1;
    clearTimeout(this.probeTimer);
    this.probeTimer = setTimeout(() => {
      if (this.link.settled() || !this.link.isOpen()) return;
      this.link.send(resumeFrame(Math.max(0, this.sentAt - RESUME_MARGIN_MS)));
    }, RESUME_PROBE_MS);
    return true;
  }

  stop(): void {
    clearTimeout(this.probeTimer);
  }

  /**
   * Пока вкладка спрятана, попытки не расходуются: сеть у телефона в фоне
   * выключена, и раньше шесть «неудач» там заканчивались красной ошибкой,
   * хотя ход на сервере шёл и ответ лежал в буфере.
   */
  private async reconnect(): Promise<boolean> {
    try {
      let attempt = 0;
      while (!this.link.settled()) {
        if (pageHidden()) {
          await whenVisible(HIDDEN_WAIT_MS);
          continue;
        }
        if (attempt >= RECOVER_DELAYS_MS.length) {
          return false;
        }
        await delay(RECOVER_DELAYS_MS[attempt]);
        attempt += 1;
        if (this.link.settled()) return true;
        try {
          await this.link.connect();
        } catch {
          this.link.drop();
          continue;
        }
        this.link.onUp();
        this.link.send(resumeFrame(this.since()));
        this.state = stepTurn(this.state, { type: "resume" });
        this.link.onState("restored");
        return true;
      }
      return false;
    } finally {
      this.running = null;
    }
  }

  /**
   * Кадров старше отправленной реплики быть не может: догоняем ровно с момента
   * отправки. Запас назад нужен только пассивному слушателю — иначе прошлый
   * ответ попадает в новый ход.
   */
  private since(): number {
    const { passive, resumeSince } = this.turn;
    if (!passive && this.sentAt > 0) {
      return this.sentAt;
    }
    const from = (passive ? resumeSince ?? this.sentAt : this.sentAt) || Date.now();
    return Math.max(0, from - RESUME_MARGIN_MS);
  }
}
