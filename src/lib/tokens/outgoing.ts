/**
 * Что уходит агенту.
 *
 * Жёсткое правило продукта: настоящие значения справочника не покидают
 * устройство. Агент — и любая модель за ним — видит только токены ⟦имя⟧,
 * а значения подставляются в интерфейсе Gena.
 *
 * Здесь единственное место, где текст готовится к отправке: новая реплика,
 * очередь, догон незавершённого хода, «повторить ответ», вложения. Если
 * подстановку забыть в одном месте — значение уйдёт агенту, поэтому все
 * пути обязаны идти через `forAgent` / `historyForAgent`.
 *
 * Второй аргумент `context` — для журнала отправок (M2): кто, куда, в каком
 * режиме. Пишутся только метаданные, содержимое не сохраняется.
 */

import { providerHost, resolvePrivacyMode } from "@/domain/privacy/mode";
import { recordAudit } from "@/storage/audit";
import type { PrivacyMode } from "@/storage/types";

import { loadMorph, morphStatus } from "./morph/service";
import { entriesFirstForSession, loadTokens, replaceValues, tokensBroken, tokensLoaded, valueMasker } from "./registry";
import type { Masker } from "@/domain/token/substitute";

/** Справочник прочитан и все записи расшифрованы — можно гарантировать подстановку. */
export function tokensReady(): boolean {
  return tokensLoaded.value && tokensBroken.value === 0;
}

/** Минимум об агенте, нужный журналу отправок. */
export interface AgentExitContext {
  agent?: {
    id?: string;
    privacy?: PrivacyMode;
    tokenOnly?: boolean;
    address?: string;
  } | null;
  sessionId?: string | null;
}

const TOKEN_PATTERN = /⟦[^⟧]+⟧/g;

/**
 * Текст для агента: только канонические ⟦токены⟧, без значений.
 *
 * Сначала `[[…]]`/`{{…}}` → ⟦…⟧, затем значения справочника → токены.
 * Режим «показ значений» на UI на это не влияет — наружу значения не уходят.
 */
export function forAgent(text: string, context?: AgentExitContext): string {
  if (!text) return text;
  // Одно значение может лежать под разными именами в разных диалогах: берём имя
  // этого диалога, иначе ответ придёт с токеном, который здесь не раскрыть.
  const outgoing = replaceValues(text, undefined, entriesFirstForSession(context?.sessionId)).text;
  if (context?.agent?.id) void auditSend(outgoing, context);
  return outgoing;
}

/**
 * Контекст для модели: подстановка применяется и к старым сообщениям —
 * диалог мог начинаться до появления справочника или до защищённого режима.
 * Журнал здесь не пишется: это те же сообщения, а не новая отправка.
 */
export function historyForAgent<T extends { content: string; sessionId?: string }>(
  list: readonly T[],
): T[] {
  const maskers = new Map<string | undefined, Masker>();
  return list.map((item) => {
    let mask = maskers.get(item.sessionId);
    if (!mask) {
      mask = valueMasker(entriesFirstForSession(item.sessionId));
      maskers.set(item.sessionId, mask);
    }
    return { ...item, content: item.content ? mask(item.content).text : item.content };
  });
}

/** Справочник не прочитан или прочитан не весь: подстановку гарантировать нельзя. */
export class TokenGuardError extends Error {
  readonly code = "token_guard";

  constructor() {
    super("token dictionary is unavailable");
    this.name = "TokenGuardError";
  }
}

interface SealableRequest {
  message: string;
  sessionId: string;
  history: { content: string; sessionId?: string }[];
  attachments?: { filename: string }[];
}

/**
 * Последний рубеж перед сетью: через него идёт любой запрос к агенту.
 *
 * Вызывающие готовят текст сами, но путей отправки много (повтор ответа, догон
 * хода, саммари, пробный ход канала), и забытая подстановка в одном из них
 * раньше означала утечку. Здесь она применяется ещё раз — проход идемпотентен.
 * Справочник или падежи ещё не прочитаны — ждём; не читаются — не отправляем.
 */
export async function sealRequest<T extends SealableRequest>(request: T): Promise<T> {
  if (!tokensReady()) await loadTokens().catch(() => undefined);
  if (!tokensReady()) throw new TokenGuardError();
  if (morphStatus.value === "idle") await loadMorph();
  const context = { sessionId: request.sessionId };
  return {
    ...request,
    message: forAgent(request.message, context),
    history: historyForAgent(request.history),
    ...(request.attachments
      ? {
          attachments: request.attachments.map((item) => ({
            ...item,
            filename: forAgent(item.filename, context),
          })),
        }
      : {}),
  };
}

/** Запись в журнал не должна ломать отправку: любая ошибка гасится. */
async function auditSend(outgoing: string, context: AgentExitContext): Promise<void> {
  try {
    const agent = context.agent;
    const mode = resolvePrivacyMode(agent);
    await recordAudit({
      agentId: agent?.id ?? "",
      ...(context.sessionId ? { sessionId: context.sessionId } : {}),
      mode,
      provider: providerHost(agent?.address),
      trusted: mode !== "tokens",
      tokens: (outgoing.match(TOKEN_PATTERN) ?? []).length,
      chars: outgoing.length,
    });
  } catch {
    // Журнал вспомогательный — из-за него сообщение не теряем.
  }
}
