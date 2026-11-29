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
  /** Провайдер отдаёт баланс и прайс моделей (`/user/balance`, `/models`). */
  balance: boolean;
}

const NONE: TransportCapabilities = {
  media: false,
  stream: false,
  resume: false,
  cancel: false,
  tools: false,
  llm: false,
  balance: false,
};

/** Таблица «протокол → возможности». */
export const CAPABILITIES: Record<Protocol, TransportCapabilities> = {
  http_json: NONE,
  openai: { ...NONE, stream: true, llm: true, balance: true },
  model_pool: { ...NONE, stream: true, llm: true, balance: true },
  model_mix: { ...NONE, stream: true, llm: true },
  pico_ws: {
    media: true,
    stream: true,
    resume: true,
    cancel: true,
    tools: true,
    llm: false,
    balance: false,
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

/**
 * Какие поля формы подключения нужны протоколу.
 *
 * Форма в `ConnectionsView` не сравнивает строку протокола, а спрашивает
 * `protocolForm()`; новый протокол добавляется правкой одной таблицы.
 */
export type FormField =
  | "providerPreset"
  | "address"
  | "key"
  | "models"
  | "preferFree"
  | "routes"
  | "contextSize"
  | "callLimit"
  | "llmModel"
  | "systemPrompt";

export type ProtocolForm = Readonly<Record<FormField, boolean>>;

const BASE_FORM: ProtocolForm = {
  providerPreset: false,
  address: true,
  key: true,
  models: false,
  preferFree: false,
  routes: false,
  contextSize: true,
  callLimit: true,
  llmModel: false,
  systemPrompt: false,
};

/** Таблица «протокол → поля формы». */
export const FORMS: Record<Protocol, ProtocolForm> = {
  http_json: { ...BASE_FORM, llmModel: true },
  openai: {
    ...BASE_FORM,
    providerPreset: true,
    models: true,
    preferFree: true,
    systemPrompt: true,
  },
  model_pool: {
    ...BASE_FORM,
    providerPreset: true,
    models: true,
    preferFree: true,
    callLimit: false,
    systemPrompt: true,
  },
  model_mix: {
    ...BASE_FORM,
    address: false,
    key: false,
    routes: true,
    preferFree: true,
    callLimit: false,
  },
  pico_ws: { ...BASE_FORM, contextSize: false },
};

/** Поля формы протокола (неизвестный протокол → как у `http_json`). */
export function protocolForm(protocol: Protocol | undefined): ProtocolForm {
  return FORMS[protocol ?? "http_json"] ?? FORMS.http_json;
}

/**
 * Откуда брать модели для таблицы цен: одна модель в настройках агента,
 * пул моделей из `config.models`, или ниоткуда.
 */
export type ModelSource = "none" | "single" | "pool";

/** Таблица «протокол → источник списка моделей». */
export const MODEL_SOURCES: Record<Protocol, ModelSource> = {
  http_json: "none",
  openai: "single",
  model_pool: "pool",
  model_mix: "none",
  pico_ws: "none",
};

/** Источник моделей протокола (неизвестный протокол → `none`). */
export function modelSourceOf(protocol: Protocol | undefined): ModelSource {
  return MODEL_SOURCES[protocol ?? "http_json"] ?? "none";
}
