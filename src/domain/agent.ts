/**
 * Агенты: настройки, транспорты, ключи, лимиты.
 *
 * Вынесено из `@/storage/types` при расколе (этап 1, 29.11.2026).
 */
import type { PrivacyMode } from "@/domain/privacy/mode";

export interface AgentSettings {
  /** Сколько последних сообщений отправлять агенту как контекст. */
  contextSize: number;
  /** Лимит вызовов агента в сутки. 0 — без лимита. */
  callLimit: number;
  /** Идентификатор LLM-модели на стороне агента. */
  llmModel: string;
  /** Стандартные сообщения: кнопки над композером, отправляются одним тапом. */
  quickReplies?: string[];
}

/** Протокол подключения к агенту. Нет поля `protocol` у старого агента → `http_json`. */
export type Protocol = "http_json" | "openai" | "pico_ws" | "model_pool" | "model_mix";

/** Модель в пуле одного провайдера. `dailyLimit` 0 — без дневного лимита. */
export interface PoolModel {
  id: string;
  free?: boolean;
  dailyLimit?: number;
}

/** Пул моделей одного провайдера: общий ключ и адрес, очередь при лимите. */
export interface ModelPoolConfig {
  models: PoolModel[];
  /** Бесплатные модели с живым дневным лимитом идут раньше остальных. */
  preferFree?: boolean;
  systemPrompt?: string;
}

/** Ссылка на модель уже сохранённого провайдера (OpenAI или пул). */
export interface MixRoute {
  agentId: string;
  model: string;
}

/** Сводка: модели разных провайдеров в заданном порядке, ключи остаются у них. */
export interface ModelMixConfig {
  routes: MixRoute[];
  preferFree?: boolean;
}

/** Настройки OpenAI-совместимого агента. */
export interface OpenAIConfig {
  model: string;
  systemPrompt?: string;
  temperature?: number;
}

/** Настройки Pico (WebSocket) агента. */
export interface PicoConfig {
  /** Автоматически переподключаться при обрыве (по умолчанию true). */
  reconnect?: boolean;
}

/** Настройки старого HTTP-JSON агента (без доп. полей). */
export interface HttpJsonConfig {
  // Поведение как у прежнего `POST {message, sessionId, settings, history}`.
}

export type AgentConfig =
  | OpenAIConfig
  | PicoConfig
  | HttpJsonConfig
  | ModelPoolConfig
  | ModelMixConfig;

export interface Agent {
  id: string;
  name: string;
  /** Адрес агента (URL endpoint / base URL / ws-URL). */
  address: string;
  /** Запечатанный ключ (enc:v1:...) либо пустая строка. В бэкап НЕ попадает. */
  sealedKey: string;
  settings: AgentSettings;
  /** Протокол подключения. Отсутствует у старых агентов → `http_json`. */
  protocol?: Protocol;
  /** Конфигурация, специфичная для протокола. */
  config?: AgentConfig;
  /** Версия схемы агента: 1 = legacy, 2 = мульти-протокол. */
  schemaVersion?: number;
  /**
   * Режим приватности подключения (M2). Нет поля — агент создан раньше:
   * смотрим `tokenOnly`, а если и его нет — работаем по прежним правилам.
   */
  privacy?: PrivacyMode;
  /**
   * «Только защищённый режим»: диалоги этого агента всегда защищённые,
   * снять защиту из чата нельзя — только здесь, в подключении.
   * @deprecated заменено на `privacy: "tokens"`, читается для старых записей.
   */
  tokenOnly?: boolean;
  createdAt: number;
  updatedAt: number;
}
