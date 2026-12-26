/**
 * Один ход Pico (или пассивное ожидание хода) на своём соединении.
 *
 * Здесь только решения: что считать ответом и чем закончить ход. Формат кадров —
 * `pico-frames.ts`, сроки — `pico-timers.ts`, «Стоп» — `pico-cancel.ts`,
 * переподключение и догон — `pico-recovery.ts`.
 */

import { newId } from "@/shared/id";
import { isTurnNotice } from "@/shared/notices";
import type { PicoConfig } from "@/storage/types";
import { AgentClientError } from "./client-error";
import { TurnCancel } from "./pico-cancel";
import { PicoConnection, WS_OPEN, type PicoFrame, type PicoSocketCtor } from "./pico-connection";
import {
  buildWsUrl,
  messageFrame,
  parsePicoFrame,
  pingFrame,
  resumeFrame,
  type PicoEvent,
} from "./pico-frames";
import { delay, withTimeout } from "./pico-page";
import { LinkRecovery } from "./pico-recovery";
import { TurnTimers } from "./pico-timers";
import type {
  TransportAttachment,
  TransportEvents,
  TransportReply,
  TransportRequest,
} from "./types";

const CONNECT_ATTEMPTS = 3;
const CONNECT_BACKOFF_MS = 1_000;
/** Сколько ждём открытия WebSocket, прежде чем повторить подключение. */
const CONNECT_TIMEOUT_MS = 15_000;

type EventOf<T extends PicoEvent["type"]> = Extract<PicoEvent, { type: T }>;

/** WebSocket берём из окружения; в тестах подставляется фабрикой. */
function resolveSocketCtor(ctor?: PicoSocketCtor): PicoSocketCtor {
  if (ctor) {
    return ctor;
  }
  const ws = (globalThis as { WebSocket?: PicoSocketCtor }).WebSocket;
  if (!ws) {
    throw new AgentClientError(
      "WebSocket is not available in this environment",
      undefined,
      "ws_connect",
    );
  }
  return ws;
}

/**
 * Запустить ход. `shouldSend=false` — ничего не отправляем, только слушаем сессию.
 */
export function runTurn(
  req: TransportRequest,
  ev: TransportEvents,
  shouldSend: boolean,
  ctor?: PicoSocketCtor,
): Promise<TransportReply> {
  if (!req.agent.address) {
    return Promise.reject(
      new AgentClientError("agent address is not set", undefined, "no_address"),
    );
  }
  const conn = new PicoConnection(resolveSocketCtor(ctor));
  return new Promise<TransportReply>((resolve, reject) => {
    new PicoTurn(req, ev, shouldSend, conn, resolve, reject).start();
  });
}

class PicoTurn {
  private readonly requestId = newId();
  /**
   * Ответы, уже показанные в ленте (`serverId` из истории). Догон после обрыва
   * приносит и их кадры: это не ответ на новую реплику и не стрим.
   */
  private readonly knownIds: ReadonlySet<string>;
  /** Шаги хода, уже отданные наверх — обновления по ним не дублируем. */
  private readonly seenSteps = new Set<string>();
  /** Финальный ответ; `null` — ответа ещё не было (только заглушка/шаги). */
  private reply: EventOf<"text"> | null = null;
  /** Последняя служебная плашка: если ход на ней и закончился, она — его итог. */
  private noticeText = "";
  /** Картинки инструментов этого хода по адресу: догон приносит кадры повторно. */
  private readonly toolMedia = new Map<string, TransportAttachment>();
  /** `error`-кадр, которому ещё даём шанс оказаться шумом. */
  private pendingError: AgentClientError | null = null;
  private settled = false;
  /** Соединение хоть раз открылось — до этого отменять нечего. */
  private opened = false;
  /** Соединение открыто прямо сейчас (а не «открывалось когда-то»). */
  private linkUp = false;

  private readonly timers: TurnTimers;
  private readonly cancel: TurnCancel;
  private readonly recovery: LinkRecovery;

  constructor(
    private readonly req: TransportRequest,
    private readonly ev: TransportEvents,
    private readonly shouldSend: boolean,
    private readonly conn: PicoConnection,
    private readonly resolve: (reply: TransportReply) => void,
    private readonly reject: (err: AgentClientError) => void,
  ) {
    this.knownIds = new Set(
      req.history
        .map((m) => m.serverId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    );
    this.timers = new TurnTimers({
      onQuiet: () => {
        if (this.reply !== null) this.succeed(this.reply);
      },
      onErrorGrace: () => {
        if (this.pendingError) this.fail(this.pendingError);
      },
      onNoticeIdle: () => {
        if (this.reply !== null) return;
        // Модель не ответила, но инструмент уже прислал картинки: отдаём их.
        if (this.toolMedia.size > 0) {
          this.succeed({ type: "text", id: "", content: this.noticeText, attachments: [] });
        } else {
          this.fail(new AgentClientError("turn ended with a notice", undefined, "ws_timeout"));
        }
      },
      onIdle: () =>
        this.fail(new AgentClientError("no events from agent", undefined, "ws_timeout")),
      onHardLimit: () =>
        this.fail(
          new AgentClientError("turn is too long, aborted by timeout", undefined, "ws_timeout"),
        ),
      onLinkSilent: () =>
        this.fail(
          new AgentClientError("connection lost: no pong", undefined, "ws_timeout", "no_pong"),
        ),
      linkOpen: () => this.isOpen(),
      ping: () => conn.send(pingFrame()),
    });
    this.cancel = new TurnCancel({
      canSend: () => !this.settled && this.opened && this.isOpen(),
      send: (frame) => conn.send(frame),
    });
    this.recovery = new LinkRecovery(
      {
        clientTurnId: this.requestId,
        text: req.message,
        passive: !shouldSend,
        resumeSince: req.resumeSince,
      },
      {
        connect: () => this.connect(),
        drop: () => conn.close(),
        isOpen: () => this.isOpen(),
        send: (frame) => conn.send(frame),
        onUp: () => {
          this.onLinkUp();
          this.timers.armIdle();
        },
        onState: (state) => ev.onLinkState?.(state),
        settled: () => this.settled,
      },
    );
  }

  start(): void {
    this.timers.armHard();
    this.req.signal?.addEventListener("abort", () =>
      this.fail(new AgentClientError("request aborted", undefined, "network", "aborted")),
    );
    this.conn.setHandlers({
      onMessage: (frame) => this.handleFrame(frame),
      onClose: () => this.handleClose(),
    });
    // Первый watchdog: агент должен подать хоть один кадр за отведённое время.
    this.timers.armIdle();
    void this.open();
  }

  // --- Соединение ---

  private isOpen(): boolean {
    return this.conn.readyState === WS_OPEN;
  }

  private connect(): Promise<void> {
    const url = buildWsUrl(this.req.agent.address, this.req.sessionId);
    return withTimeout(
      this.conn.connect(url, this.req.apiKey),
      CONNECT_TIMEOUT_MS,
      "WebSocket connect timeout",
    );
  }

  private onLinkUp(): void {
    this.opened = true;
    this.linkUp = true;
    this.timers.linkAlive();
    // Связь проверяем прикладным ping и в пассивном ожидании тоже.
    this.timers.startPings();
  }

  /** Первое подключение: несколько попыток, затем реплика или запрос кадров. */
  private async open(): Promise<void> {
    const cfg = (this.req.agent.config ?? {}) as PicoConfig;
    const maxAttempts = cfg.reconnect === false ? 1 : CONNECT_ATTEMPTS;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (this.settled) {
        return;
      }
      try {
        await this.connect();
        this.onLinkUp();
        this.cancel.register(this.req.agent.address, this.req.sessionId);
        this.greet();
        return;
      } catch (err) {
        lastErr = err;
        this.conn.close();
        if (attempt < maxAttempts - 1) {
          await delay(CONNECT_BACKOFF_MS * 2 ** attempt);
        }
      }
    }
    const detail = lastErr instanceof Error ? lastErr.message : String(lastErr);
    this.fail(new AgentClientError("could not connect", undefined, "ws_connect", detail));
  }

  /** Первый кадр в открытое соединение. */
  private greet(): void {
    if (this.shouldSend) {
      this.conn.send(messageFrame(this.requestId, this.req));
      this.recovery.messageSent();
      return;
    }
    // Пассивное ожидание: ничего не отправляем, просим пропущенные кадры
    // (`turn.resume`) — так после закрытия приложения ответ подбирается
    // сразу, без окна ожидания. Старый сервер кадр просто проигнорирует.
    const since = this.req.resumeSince;
    if (typeof since === "number" && since > 0) {
      this.conn.send(resumeFrame(since));
    }
  }

  private handleClose(): void {
    // Сокет закрыли мы сами (конец хода, неудачная попытка) — не ошибка.
    if (this.settled || !this.linkUp) {
      return;
    }
    this.linkUp = false;
    if (this.pendingError) {
      this.fail(this.pendingError);
      return;
    }
    if (this.reply !== null) {
      this.succeed(this.reply);
      return;
    }
    // Связь пропала до ответа. В фоне это штатное поведение браузера:
    // молча переподключаемся и добираем кадры хода, ошибку показываем
    // только если восстановиться не удалось.
    void this.recovery.run().then((ok) => {
      if (!ok) {
        this.fail(new AgentClientError("connection closed", undefined, "ws_closed"));
      }
    });
  }

  // --- Кадры сервера ---

  private handleFrame(frame: PicoFrame): void {
    const event = parsePicoFrame(frame);
    switch (event.type) {
      // Служебные ответы ход не продлевают: иначе watchdog молчания никогда
      // бы не сработал.
      case "pong":
        this.timers.linkAlive();
        return;
      case "cancelAck":
        this.cancel.acknowledge(event.requestId, event.result);
        return;
      case "missed":
        this.replayMissed(event);
        return;
      default:
        this.touch();
        this.applyEvent(event);
    }
  }

  /** Кадр пришёл — агент жив, сдвигаем watchdog и снимаем «шумовые» таймеры. */
  private touch(): void {
    this.timers.linkAlive();
    this.recovery.frameReceived();
    // Следующий кадр доказал, что ход жив: отложенная ошибка была шумом.
    this.timers.disarmError();
    this.pendingError = null;
    this.timers.disarmNotice();
    this.timers.armIdle();
  }

  private applyEvent(event: PicoEvent): void {
    switch (event.type) {
      case "typing":
        // Индикатор гаснет перед финальным ответом — ход это не завершает.
        this.ev.onTyping?.(event.on);
        return;
      case "deleted":
        // Сервер правит историю: сообщения с таким id больше нет.
        if (!event.id) return;
        if (this.reply?.id === event.id) {
          this.reply = null;
        }
        this.ev.onDelete?.(event.id);
        return;
      case "error":
        this.holdError(event);
        return;
      case "step":
        if (!this.knownIds.has(event.id)) this.showStep(event);
        return;
      case "text":
        // Догон отдаёт и кадры уже показанного ответа: `message_id` совпадает с
        // историей ленты. Принять его за ответ — значит закрыть новый ход старым
        // текстом и не дождаться настоящего.
        if (this.knownIds.has(event.id)) {
          // Картинки, пришедшие перед показанным ответом, — тоже из прошлого хода.
          this.toolMedia.clear();
          return;
        }
        this.showText(event);
        return;
      case "toolMedia":
        for (const item of event.attachments) {
          this.toolMedia.set(item.url, item);
        }
        return;
    }
  }

  /** Пропущенные кадры применяем как обычные, затем решаем, жив ли ход. */
  private replayMissed({ frames, active }: EventOf<"missed">): void {
    for (const item of frames) {
      if (item && typeof item === "object") {
        this.handleFrame(item);
      }
    }
    this.ev.onTurnState?.({ active, frames: frames.length });
    if (active || this.reply !== null) {
      return;
    }
    // Пассивное ожидание: хода на сервере нет — ответа уже не будет,
    // наверх уходит `no_active_turn`, и реплика повторяется.
    if (!this.shouldSend) {
      this.fail(new AgentClientError("turn is not running", undefined, "no_active_turn"));
      return;
    }
    // Сокет мог умереть сразу после отправки — сервер ещё не успел начать
    // ход. Спрашиваем ещё пару раз, прежде чем считать реплику потерянной:
    // иначе повторная отправка создавала дубль хода.
    if (!this.recovery.probeAgain()) {
      this.fail(new AgentClientError("turn is not running", undefined, "turn_lost"));
    }
  }

  private holdError(event: EventOf<"error">): void {
    if (event.requestId && event.requestId !== this.requestId) {
      return;
    }
    // Пассивное соединение чужие ошибки не разбирает; после ответа — шум.
    if (!this.shouldSend || this.reply !== null) {
      return;
    }
    // Не рубим ход сразу: посреди живой генерации такие кадры бывают шумом.
    this.pendingError = new AgentClientError(event.message, undefined, "pico_error", event.code);
    this.timers.armError();
  }

  /** Шаг хода (мысль/вызовы инструментов): отдаём один раз, обновления — тихо. */
  private showStep({ id, kind, content, model, usage }: EventOf<"step">): void {
    if (!id || !content) return;
    if (this.seenSteps.has(id)) {
      this.ev.onUpdate?.(id, content);
      return;
    }
    this.seenSteps.add(id);
    this.ev.onMessage?.({ id, kind, content, model, usage });
  }

  /** Финальное сообщение или его обновление: заменяем ответ, стримим прирост. */
  private showText(event: EventOf<"text">): void {
    const { id, content } = event;
    // Обновление чужого финального сообщения игнорируем.
    if (this.reply && id && this.reply.id && id !== this.reply.id) {
      return;
    }
    // Плашка об ошибке — не ответ: показываем строкой статуса, ход продолжается.
    // Если после неё ничего не придёт — ход действительно умер.
    if (this.reply === null && isTurnNotice(content)) {
      this.ev.onNotice?.(content);
      this.noticeText = content;
      this.timers.armNotice();
      return;
    }
    const previous = this.reply?.id === id ? this.reply.content : "";
    const chunk = content.startsWith(previous) ? content.slice(previous.length) : content;
    if (chunk) {
      this.ev.onDelta?.(id, chunk);
    }
    this.reply = event;
    // Стрим-обновления сдвигают таймер, поэтому длинный ответ не обрывается.
    this.timers.armQuiet();
  }

  // --- Конец хода ---

  private succeed({ id, content, attachments, model }: EventOf<"text">): void {
    const all = new Map(this.toolMedia);
    for (const item of attachments) {
      all.set(item.url, item);
    }
    this.finish(() =>
      this.resolve({
        reply: content,
        ...(all.size > 0 ? { attachments: [...all.values()] } : {}),
        ...(id ? { serverId: id } : {}),
        ...(model ? { model } : {}),
      }),
    );
  }

  private fail(err: AgentClientError): void {
    this.finish(() => this.reject(err));
  }

  private finish(settle: () => void): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.timers.stop();
    this.recovery.stop();
    this.cancel.turnFinished();
    this.conn.close();
    settle();
  }
}
