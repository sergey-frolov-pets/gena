import type { Agent, AgentSettings } from "@/domain/agent";
import type { PrivacyMode } from "@/domain/privacy/mode";

/**
 * Доменные типы Gena.
 *
 * Agent — подключение к агенту (аналог «сервера» у мессенджера):
 *   адрес + ключ (хранится зашифрованным) + настройки чата.
 * Session — диалог с агентом. Message — сообщение в сессии.
 */

/**
 * Привести число из формы к целому ≥ 0.
 * Пустая строка, мусор и `NaN` → 0; дробное округляется.
 */
export function toCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n));
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  contextSize: 20,
  callLimit: 0,
  llmModel: "",
  quickReplies: [],
};

/** Сколько стандартных сообщений хранить у агента. */
export const MAX_QUICK_REPLIES = 12;
/** Предельная длина одного стандартного сообщения. */
export const QUICK_REPLY_MAX_LEN = 200;

/**
 * Стандартные сообщения агента: одна строка — одна кнопка.
 * Принимает и массив, и текст из формы; пустые строки, дубли и хвосты отбрасываются.
 */
export function normalizeQuickReplies(input: unknown): string[] {
  const list = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split("\n")
      : [];
  const out: string[] = [];
  for (const item of list) {
    const text = String(item ?? "")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, QUICK_REPLY_MAX_LEN);
    if (!text || out.includes(text)) continue;
    out.push(text);
    if (out.length >= MAX_QUICK_REPLIES) break;
  }
  return out;
}

/** Версия схемы для новых (мульти-протокольных) агентов. */
export const SCHEMA_VERSION = 2;

/**
 * Привести агента к каноничной форме. Идемпотентно: повторный вызов не меняет результат.
 * Старые агенты (без protocol/config) читаются как `http_json` c пустым `config`.
 */
export function normalizeAgent(raw: Agent): Agent {
  // Миграция M2: старый флаг превращается в режим, само поле больше не пишем.
  const { tokenOnly, ...rest } = raw;
  const privacy: PrivacyMode | undefined =
    rest.privacy ?? (tokenOnly === true ? "tokens" : undefined);
  return {
    ...rest,
    ...(privacy ? { privacy } : {}),
    settings: {
      ...raw.settings,
      quickReplies: normalizeQuickReplies(raw.settings?.quickReplies),
    },
    protocol: raw.protocol ?? "http_json",
    config: raw.config ?? {},
    schemaVersion: raw.schemaVersion ?? (raw.protocol ? SCHEMA_VERSION : 1),
  };
}

// Типы живут в домене; здесь — ре-экспорт для совместимости импортов.
export type { PrivacyMode } from "@/domain/privacy/mode";
export type { AgentSettings, Protocol, PoolModel, ModelPoolConfig, MixRoute, ModelMixConfig, OpenAIConfig, PicoConfig, HttpJsonConfig, AgentConfig, Agent } from "@/domain/agent";
export type { Session, CachedSummary, Project, GenaServer, ServerLastCheck } from "@/domain/session";
export type { MessageRole, MessageAttachment, MessageKind, Message, UsageRecord } from "@/domain/message";
export type { TokenType, TokenSource, PrivacyOccurrence, TokenNumberMode, TokenPercentHint, TokenAllowForAgent, TokenRecord, MorphRecord } from "@/domain/token-record";
export type { AuditEntry } from "@/domain/audit";
