/**
 * Протокол агента и его возможности — модель предметной области.
 *
 * UI спрашивает таблицу «протокол → что умеет», а не сравнивает строку
 * протокола. Транспорты (`@/infrastructure/transports`) отдают значение
 * отсюда же, поэтому таблица — единственный источник правды.
 */

import type { Protocol } from "@/domain/agent";

/** Что умеет протокол. */
export interface TransportCapabilities {
  /** Приём вложений (изображения, документы) в запросе. */
  media: boolean;
  /** Потоковые дельты ответа. */
  stream: boolean;
  /** Подбор уже идущего хода после перезапуска (`listen` + `turn.resume`). */
  resume: boolean;
  /** Остановка хода на стороне сервера. */
  cancel: boolean;
  /** Вызовы инструментов в ответе. */
  tools: boolean;
  /** Прямой разговор с моделью, а не с агентом. */
  llm: boolean;
}

const NONE: TransportCapabilities = {
  media: false,
  stream: false,
  resume: false,
  cancel: false,
  tools: false,
  llm: false,
};

/** Таблица «протокол → возможности». */
export const CAPABILITIES: Record<Protocol, TransportCapabilities> = {
  http_json: NONE,
  openai: { ...NONE, stream: true, llm: true },
  model_pool: { ...NONE, stream: true, llm: true },
  model_mix: { ...NONE, stream: true, llm: true },
  pico_ws: {
    media: true,
    stream: true,
    resume: true,
    cancel: true,
    tools: true,
    llm: false,
  },
};

/** Возможности протокола (нет поля у старого агента → `http_json`). */
export function capabilitiesOfProtocol(
  protocol: Protocol | undefined,
): TransportCapabilities {
  return CAPABILITIES[protocol ?? "http_json"] ?? NONE;
}

/** Операция, которой протокол не умеет: UI должен скрывать контрол, а не ловить ошибку. */
export class NotSupportedError extends Error {
  constructor(
    readonly protocol: Protocol,
    readonly operation: keyof TransportCapabilities,
  ) {
    super(`protocol ${protocol} does not support ${operation}`);
    this.name = "NotSupportedError";
  }
}
