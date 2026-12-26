/**
 * Саммари сессии и проекта.
 *
 * Считает выбранный агент (у сервера Gena нет ключей моделей): текст диалога
 * сжимается в короткую выжимку, которая потом уходит в контекст другого
 * диалога вместо всей переписки. Готовое саммари кешируется — на сервере для
 * серверных сессий, локально для локальных.
 *
 * Повторный расчёт берёт прежнее саммари и только новые сообщения после
 * `coveredUntil` — так длинный диалог не перегоняется целиком.
 */

import { sendToAgent } from "@/lib/agent/agent-client";
import { forAgent } from "@/lib/tokens/outgoing";
import { SUMMARY_SOURCE_LIMIT, truncateContext } from "@/lib/context/context-bridge";
import { sessionToMarkdown } from "@/lib/session/session-export";
import type { Agent, CachedSummary, Message, Session } from "@/storage/types";

/** Отдельный «диалог» у агента: саммари не должно попадать в память чата. */
const SUMMARY_SESSION = "gena-summary";

export interface SummaryResult {
  text: string;
  model?: string;
  /** Исходник не поместился целиком — саммари по обрезанному тексту. */
  truncated: boolean;
  /** Сколько сообщений вошло в саммари. */
  coveredMessageCount: number;
  /** `createdAt` последнего учтённого сообщения. */
  coveredUntil: number;
}

/** Диалог в текст для саммари: markdown как в экспорте, но без шапки с датами. */
export function transcriptOfSession(_session: Pick<Session, "title">, messages: Message[]): string {
  const parts: string[] = [];
  for (const message of messages) {
    if (message.kind === "thought") continue;
    if (message.kind === "tool_calls") continue;
    const who = message.role === "assistant" ? "Агент" : message.role === "system" ? "Система" : "Пользователь";
    parts.push(`${who}: ${message.content.trim()}`);
  }
  return parts.join("\n\n");
}

/** Несколько диалогов проекта — по порядку, каждый со своим заголовком. */
export function transcriptOfProject(
  sessions: { session: Pick<Session, "title">; messages: Message[] }[],
): string {
  return sessions
    .map(({ session, messages }) => {
      const body = transcriptOfSession(session, messages);
      if (!body.trim()) return "";
      return `### ${session.title || "без названия"}\n\n${body}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

export type SummaryKind = "session" | "project";

/** Саммари свежее: есть текст, сервер не пометил stale, счётчик сообщений совпал. */
export function summaryIsFresh(
  summary: CachedSummary | undefined,
  messageCount: number,
): boolean {
  if (!summary) return false;
  const text = summary.text?.trim();
  if (!text) return false;
  if (summary.stale) return false;
  if (summary.coveredMessageCount == null) {
    // Старые записи без покрытия: считаем свежими, пока сервер не сказал иначе.
    return true;
  }
  return summary.coveredMessageCount === messageCount;
}

/** Последний `createdAt` в ленте; 0 — лента пуста. */
export function lastMessageAt(messages: Message[]): number {
  let max = 0;
  for (const message of messages) {
    if (message.createdAt > max) max = message.createdAt;
  }
  return max;
}

/**
 * Тело для агента: либо весь диалог, либо «старое саммари + новые реплики».
 * Покрытие — по `createdAt`, чтобы удаление старых сообщений не ломало срез.
 */
export function sessionSummarySource(
  session: Pick<Session, "title">,
  messages: Message[],
  previous?: CachedSummary,
): { body: string; incremental: boolean } {
  const coveredUntil = previous?.coveredUntil;
  const previousText = previous?.text?.trim();
  if (previousText && coveredUntil != null) {
    const newer = messages.filter((message) => message.createdAt > coveredUntil);
    if (newer.length > 0 && newer.length < messages.length) {
      const delta = transcriptOfSession(session, newer);
      if (delta.trim()) {
        return {
          incremental: true,
          body: [
            "Предыдущее саммари:",
            previousText,
            "",
            "Новые сообщения с прошлого саммари:",
            delta,
          ].join("\n"),
        };
      }
    }
  }
  return { incremental: false, body: transcriptOfSession(session, messages) };
}

/** То же для проекта: прежнее саммари + новые реплики по всем диалогам. */
export function projectSummarySource(
  name: string,
  sessions: { session: Pick<Session, "title">; messages: Message[] }[],
  previous?: CachedSummary,
): { body: string; incremental: boolean } {
  const coveredUntil = previous?.coveredUntil;
  const previousText = previous?.text?.trim();
  if (previousText && coveredUntil != null) {
    const newer = sessions
      .map(({ session, messages }) => ({
        session,
        messages: messages.filter((message) => message.createdAt > coveredUntil),
      }))
      .filter((entry) => entry.messages.length > 0);
    const totalNew = newer.reduce((sum, entry) => sum + entry.messages.length, 0);
    const totalAll = sessions.reduce((sum, entry) => sum + entry.messages.length, 0);
    if (totalNew > 0 && totalNew < totalAll) {
      const delta = transcriptOfProject(newer);
      if (delta.trim()) {
        return {
          incremental: true,
          body: [
            `Предыдущее саммари проекта «${name}»:`,
            previousText,
            "",
            "Новые сообщения с прошлого саммари:",
            delta,
          ].join("\n"),
        };
      }
    }
  }
  return { incremental: false, body: transcriptOfProject(sessions) };
}

/** Инструкция агенту: только факты, без пересказа и без вступлений. */
export function summaryInstruction(
  title: string,
  body: string,
  kind: SummaryKind = "session",
  incremental = false,
): string {
  const what =
    kind === "project"
      ? `несколько диалогов одного проекта «${title}»`
      : `один диалог «${title}»`;
  const task = incremental
    ? `Обнови саммари ${what}: учти новые сообщения, сохрани всё важное из предыдущего саммари.`
    : `Сожми ${what} в саммари для передачи в другой диалог.`;
  return [
    task,
    "",
    "Правила:",
    "- только то, что есть в тексте; ничего не додумывай;",
    "- сохрани решения, договорённости, цифры, имена, сроки и термины;",
    "- отдельным блоком «Открытые вопросы» — что осталось нерешённым;",
    "- 150–400 слов, короткими пунктами, без вступлений вроде «в этом диалоге»;",
    "- не цитируй реплики целиком.",
    "",
    "Текст:",
    body,
    "",
    "Ответь только саммари, без пояснений.",
  ].join("\n");
}

export interface SummarizeOptions {
  agent: Agent;
  apiKey: string;
  title: string;
  body: string;
  kind?: SummaryKind;
  incremental?: boolean;
  signal?: AbortSignal;
  peers?: Agent[];
  openKey?: (agent: Agent) => Promise<string>;
}

/** Убирает тройные кавычки, если модель обернула ответ в блок кода. */
export function cleanSummary(raw: string): string {
  let text = String(raw ?? "").trim();
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text);
  if (fenced) text = fenced[1].trim();
  return text;
}

/** Считает саммари выбранным агентом. Сеть — одна отправка без истории. */
export async function summarize(options: SummarizeOptions): Promise<Omit<SummaryResult, "coveredMessageCount" | "coveredUntil">> {
  const { agent, apiKey, title } = options;
  // Подстановка — до обрезки: половину значения на краю она уже не узнает.
  const source = truncateContext(forAgent(options.body), SUMMARY_SOURCE_LIMIT);
  if (!source.text.trim()) {
    throw new Error("нечего сжимать: текст пустой");
  }
  const response = await sendToAgent(
    agent,
    apiKey,
    {
      message: summaryInstruction(title, source.text, options.kind ?? "session", options.incremental),
      sessionId: SUMMARY_SESSION,
      settings: { ...agent.settings, contextSize: 0 },
      history: [],
    },
    {
      signal: options.signal,
      peers: options.peers,
      openKey: options.openKey,
    },
  );
  const text = cleanSummary(response.reply);
  if (!text) {
    throw new Error("агент вернул пустой ответ");
  }
  return { text, model: response.model, truncated: source.truncated };
}

/** Саммари из готовых сессии и сообщений — короткая обёртка для UI. */
export async function summarizeSession(
  session: Session,
  messages: Message[],
  options: Omit<SummarizeOptions, "title" | "body" | "kind" | "incremental">,
  previous?: CachedSummary,
): Promise<SummaryResult> {
  const source = sessionSummarySource(session, messages, previous);
  const result = await summarize({
    ...options,
    title: session.title,
    body: source.body,
    kind: "session",
    incremental: source.incremental,
  });
  return {
    ...result,
    coveredMessageCount: messages.length,
    coveredUntil: lastMessageAt(messages),
  };
}

/** Саммари проекта из его сессий. */
export async function summarizeProject(
  name: string,
  sessions: { session: Session; messages: Message[] }[],
  options: Omit<SummarizeOptions, "title" | "body" | "kind" | "incremental">,
  previous?: CachedSummary,
): Promise<SummaryResult> {
  const source = projectSummarySource(name, sessions, previous);
  const result = await summarize({
    ...options,
    title: name,
    body: source.body,
    kind: "project",
    incremental: source.incremental,
  });
  const coveredMessageCount = sessions.reduce((sum, entry) => sum + entry.messages.length, 0);
  const coveredUntil = Math.max(0, ...sessions.map((entry) => lastMessageAt(entry.messages)));
  return { ...result, coveredMessageCount, coveredUntil };
}

/** Полный текст диалога для режима «передать целиком». */
export function fullSessionText(session: Session, messages: Message[]): string {
  return sessionToMarkdown(session, messages);
}

/** Шаблон беклога нового проекта. */
export const DEFAULT_PROJECT_BACKLOG = [
  "# Беклог",
  "",
  "## Сделано",
  "",
  "- ",
  "",
  "## В работе",
  "",
  "- ",
  "",
  "## Предстоит",
  "",
  "- ",
  "",
].join("\n");
