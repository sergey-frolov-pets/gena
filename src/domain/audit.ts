/**
 * Журнал действий: кто, когда, что.
 *
 * Вынесено из `@/storage/types` при расколе (этап 1, 29.11.2026).
 */
import type { PrivacyMode } from "@/domain/privacy/mode";

/**
 * Запись журнала отправок: только метаданные, без текста и без значений.
 * Хост вместо полного URL — в пути иногда живут идентификаторы.
 */
export interface AuditEntry {
  id: string;
  agentId: string;
  sessionId?: string;
  /** Режим приватности на момент отправки. */
  mode: PrivacyMode;
  /** Хост провайдера (`api.example.com`); пусто — адрес не разобрался. */
  provider: string;
  /** Провайдер входил в список доверенных. */
  trusted: boolean;
  /** Сколько подстановок было в отправленном тексте. */
  tokens: number;
  /** Длина ушедшего текста. */
  chars: number;
  createdAt: number;
}
