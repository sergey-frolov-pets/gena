/**
 * Формат кадров Pico: разбор входящих и сборка исходящих.
 *
 * Здесь нет состояния хода — только перевод между JSON на проводе и событиями,
 * которыми пользуется `pico-turn.ts`. Примеры кадров, записанные с кода GenaClaw,
 * лежат в `src/test/fixtures/pico/` (см. `scripts/pico-fixtures.mjs`).
 */

import { newId } from "@/shared/id";
import { parseIncomingAttachments } from "@/lib/app/media";
import type { PicoFrame } from "./pico-connection";
import type { CancelResult, TransportAttachment, TransportRequest } from "./types";

/** Сколько пропущенных кадров просим за раз — столько же держит буфер сервера. */
const RESUME_LIMIT = 200;

export function buildWsUrl(address: string, sessionId: string): string {
  let url = address.trim();
  if (!url.includes("/pico/ws")) {
    url = url.replace(/\/+$/, "") + "/pico/ws";
  }
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}session_id=${encodeURIComponent(sessionId)}`;
}

/** Что означает кадр сервера для хода. */
export type PicoEvent =
  | { type: "pong" }
  /** Подтверждение отмены; `requestId` — id нашего кадра `cancel`. */
  | { type: "cancelAck"; requestId: string; result: CancelResult }
  /** Пропущенные кадры: их проигрывают по порядку как обычные. */
  | { type: "missed"; frames: PicoFrame[]; active: boolean }
  | { type: "typing"; on: boolean }
  | { type: "deleted"; id: string }
  | { type: "error"; requestId: string; code?: string; message: string }
  /** Шаг хода: мысль или вызовы инструментов. */
  | {
      type: "step";
      id: string;
      kind: "thought" | "tool_calls";
      content: string;
      model?: string;
      usage?: unknown;
    }
  /**
   * Картинки инструмента, показанные посреди хода (`kind: "tool_media"`).
   * Ход они не завершают: прикладываются к ответу, который придёт следом.
   */
  | { type: "toolMedia"; id: string; attachments: TransportAttachment[] }
  /** Сообщение без `kind`: ответ, его стрим-обновление или служебная плашка. */
  | {
      type: "text";
      id: string;
      content: string;
      attachments: TransportAttachment[];
      model?: string;
    }
  /** Заглушка «думаю…» или неизвестный кадр: доказывает только, что агент жив. */
  | { type: "other" };

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseMessage(payload: Record<string, unknown>): PicoEvent {
  // Заглушка «думаю…» — не ответ, в историю она попадать не должна.
  if (payload.placeholder === true) {
    return { type: "other" };
  }
  const id = str(payload.message_id);
  const content = str(payload.content);
  const model = str(payload.model_name) || undefined;
  const kind = str(payload.kind);
  if (kind === "thought" || kind === "tool_calls") {
    return { type: "step", id, kind, content, model, usage: payload.usage };
  }
  if (kind === "tool_media") {
    return { type: "toolMedia", id, attachments: parseIncomingAttachments(payload.attachments) };
  }
  if (kind) {
    return { type: "other" };
  }
  return {
    type: "text",
    id,
    content,
    attachments: parseIncomingAttachments(payload.attachments),
    model,
  };
}

export function parsePicoFrame(frame: PicoFrame): PicoEvent {
  const payload = (frame.payload ?? {}) as Record<string, unknown>;
  switch (frame.type) {
    case "pong":
      return { type: "pong" };
    case "cancel":
      return {
        type: "cancelAck",
        requestId: str(payload.request_id) || str(frame.id),
        result: { accepted: payload.accepted === true, reason: str(payload.reason) || undefined },
      };
    case "turn.resume":
    case "message.history":
      return {
        type: "missed",
        frames: Array.isArray(payload.frames) ? (payload.frames as PicoFrame[]) : [],
        active: payload.active === true,
      };
    case "typing.start":
      return { type: "typing", on: true };
    case "typing.stop":
      return { type: "typing", on: false };
    case "message.delete":
      return { type: "deleted", id: str(payload.message_id) };
    case "error":
      return {
        type: "error",
        requestId: str(payload.request_id),
        code: str(payload.code) || undefined,
        message: str(payload.message) || "agent error",
      };
    case "message.create":
    case "message.update":
      return parseMessage(payload);
    default:
      return { type: "other" };
  }
}

export function pingFrame(): PicoFrame {
  return { type: "ping", id: newId(), timestamp: Date.now() };
}

export function cancelFrame(id: string): PicoFrame {
  return { type: "cancel", id, timestamp: Date.now(), payload: {} };
}

/** Просьба прислать балансы провайдеров, которые знает шлюз. */
export function budgetFrame(): PicoFrame {
  return { type: "budget.get", id: newId(), timestamp: Date.now(), payload: {} };
}

/** Просьба прислать кадры новее `since` (Unix-мс). */
export function resumeFrame(since: number): PicoFrame {
  return {
    type: "turn.resume",
    id: newId(),
    timestamp: Date.now(),
    payload: { since, limit: RESUME_LIMIT },
  };
}

/** Реплика пользователя; `id` вернётся в `request_id` ошибки. */
export function messageFrame(
  id: string,
  req: Pick<TransportRequest, "message" | "media" | "attachments">,
): PicoFrame {
  return {
    type: "message.send",
    id,
    timestamp: Date.now(),
    payload: {
      content: req.message,
      ...(req.media && req.media.length > 0 ? { media: req.media } : {}),
      ...(req.attachments && req.attachments.length > 0
        ? {
            // Сервер ждёт snake_case (см. pkg/channels/pico/attachments.go).
            attachments: req.attachments.map((a) => ({
              data_url: a.dataUrl,
              filename: a.filename,
              content_type: a.contentType,
              ...(a.type === "chunk"
                ? {
                    type: a.type,
                    upload_id: a.uploadId,
                    part: a.part,
                    parts: a.parts,
                    total_size: a.totalSize,
                    sha256: a.sha256,
                  }
                : {}),
            })),
          }
        : {}),
    },
  };
}
