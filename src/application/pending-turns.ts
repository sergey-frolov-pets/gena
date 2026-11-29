/**
 * Незавершённые ходы: кто помнит, кто забывает.
 *
 * Правила хранения (сколько держать, как искать последний) лежат в домене
 * `domain/turn/draft.ts`. Здесь — единственный владелец чтения и записи:
 * раньше вью само собирало `readText`/`parsePending`/`writeText` в трёх
 * функциях, и любая правка формата требовала помнить про все.
 */

import {
  MAX_PENDING,
  PENDING_KEY,
  forgetPending,
  parsePending,
  pendingFor,
  rememberPending,
} from "@/domain/turn/draft";
import type { PendingTurn } from "@/domain/turn/resume";

export interface PendingTurnsDeps {
  /** Прочитать сырое значение из хранилища (`null` — ничего нет). */
  read: (key: string) => string | null;
  /** Записать сырое значение (ошибки хранилища глотает вызывающий). */
  write: (key: string, raw: string) => void;
  /** Сколько ходов помнить (по умолчанию доменный предел). */
  max?: number;
}

export interface PendingTurns {
  /** Все незавершённые ходы, старые первыми. */
  list: () => PendingTurn[];
  /** Запомнить отправленную реплику. */
  remember: (turn: PendingTurn) => void;
  /** Ответ пришёл или повтор больше не нужен. */
  forget: (sessionId: string, text: string) => void;
  /** Последний незавершённый ход диалога. */
  forSession: (sessionId: string) => PendingTurn | null;
}

export function createPendingTurns(deps: PendingTurnsDeps): PendingTurns {
  const max = deps.max ?? MAX_PENDING;

  function list(): PendingTurn[] {
    return parsePending(deps.read(PENDING_KEY));
  }

  function save(turns: PendingTurn[]): void {
    // Домен уже режет список до MAX_PENDING, здесь — свой предел на случай
    // другой политики (тесты, будущие экраны).
    const trimmed = turns.length > max ? turns.slice(-max) : turns;
    deps.write(PENDING_KEY, JSON.stringify(trimmed));
  }

  return {
    list,
    remember: (turn) => save(rememberPending(list(), turn)),
    forget: (sessionId, text) => save(forgetPending(list(), sessionId, text)),
    forSession: (sessionId) => pendingFor(list(), sessionId),
  };
}
