/**
 * Сообщения диалога и счётчики вызовов.
 *
 * Вынесено из `@/storage/types` при расколе (этап 1, 29.11.2026).
 */
export type MessageRole = "user" | "assistant" | "system";

/** Вложение сообщения. В историю кладём только миниатюру, не оригинал. */
export interface MessageAttachment {
  /** `image` — картинка, `file` — документ (в агенте он уже как текст). */
  kind: "image" | "file";
  /** data-URL миниатюры (≤ 200 px) — только у изображений. */
  thumb?: string;
  width?: number;
  height?: number;
  /** Имя файла: у документа показывается в плашке, у картинки — по наведению. */
  name?: string;
  /** Размер файла в байтах (только для `file`). */
  bytes?: number;
  /**
   * MIME-тип от сервера. Нужен, чтобы сохранить вложение с правильным
   * расширением, когда сервер не прислал имя файла.
   */
  mime?: string;
  /**
   * Путь на сервере (`/pico/media/<ref>`) для входящих изображений —
   * полный размер догружается авторизованным `fetch` при просмотре.
   */
  refUrl?: string;
}

/** Тип сообщения: мысли и вызовы инструментов в контекст модели НЕ попадают. */
export type MessageKind = "text" | "thought" | "tool_calls";

export interface Message {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  /** Сколько шёл ответ: от отправки реплики до этого сообщения (мс). */
  elapsedMs?: number;
  /** Тип сообщения. Нет поля → обычное текстовое. */
  kind?: MessageKind;
  /** Идентификатор сообщения на стороне сервера (для `message.update`). */
  serverId?: string;
  /** Идентификатор сообщения на сервере Gena — защита от дублей при синхронизации. */
  remoteId?: string;
  /** Имя модели, сгенерировавшей сообщение (если сервер сообщил). */
  model?: string;
  /** Агент, который написал этот ответ. Нет поля — агент сессии на тот момент. */
  responderId?: string;
  /** Расход токенов за ход (если сервер сообщил). */
  usage?: unknown;
  /** Вложения (только изображения — их принимает сервер Pico). */
  attachments?: MessageAttachment[];
  /** Когда сообщение отредактировано (мс). */
  editedAt?: number;
  /** Прежние редакции текста, от старой к новой. */
  edits?: string[];
}

/**
 * Счётчик вызовов агента за календарный день (UTC).
 * Ключ в сторе `usage` — agentId. При смене дня счётчик сбрасывается.
 */
export interface UsageRecord {
  agentId: string;
  /** День в формате YYYY-MM-DD (UTC). */
  day: string;
  /** Сколько вызовов сделано в этот день. */
  count: number;
}
