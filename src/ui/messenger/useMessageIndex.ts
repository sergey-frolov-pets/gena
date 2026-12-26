/**
 * История диалогов в памяти — для пометок списка, поиска и расхода комнаты.
 *
 * Вся история читается из базы один раз. Дальше перечитываются только
 * диалоги, в которых что-то изменилось: об этом сообщает запись в базу, а
 * правку из другой вкладки видно по времени и числу сообщений сессии.
 */
import { computed, onScopeDispose, shallowRef } from "vue";
import { groupMessagesBySession, messagesOfSession } from "@/domain/messenger/messages-by-session";
import { listAllMessages, listMessages, listSessions, onMessagesChanged } from "@/storage/db";
import type { Message, Session } from "@/storage/types";

function stampOf(session: Session): string {
  return `${session.updatedAt}:${session.messageCount}`;
}

export function useMessageIndex() {
  /** Без глубокой обёртки: иначе каждая строка тормозит телефон на длинной переписке. */
  const bySession = shallowRef<Map<string, Message[]>>(new Map());
  /** Состояние сессии, для которого её сообщения уже прочитаны. */
  const stamps = new Map<string, string>();
  const changed = new Set<string>();
  let loaded = false;
  let queue: Promise<void> = Promise.resolve();

  onScopeDispose(onMessagesChanged((sessionId) => changed.add(sessionId)));

  /** Все сообщения в порядке базы (по id). Считается, только когда идёт поиск. */
  const allMessages = computed(() =>
    [...bySession.value.values()].flat().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  );

  function messagesOf(sessionId: string): Message[] {
    return messagesOfSession(bySession.value, sessionId);
  }

  async function loadAll(): Promise<void> {
    // Сессии читаем раньше сообщений: если между чтениями что-то допишут,
    // отметка окажется старой и диалог просто перечитается ещё раз.
    const known = await listSessions();
    changed.clear();
    const rows = await listAllMessages();
    for (const session of known) stamps.set(session.id, stampOf(session));
    bySession.value = groupMessagesBySession(rows);
    loaded = true;
  }

  async function loadChanged(sessions: readonly Session[]): Promise<void> {
    const next = new Map<string, string>();
    for (const session of sessions) {
      const stamp = stampOf(session);
      if (stamps.get(session.id) !== stamp) next.set(session.id, stamp);
    }
    const ids = [...new Set([...changed, ...next.keys()])];
    if (ids.length === 0) return;
    changed.clear();
    let lists: Message[][];
    try {
      lists = await Promise.all(ids.map((id) => listMessages(id)));
    } catch (err) {
      for (const id of ids) changed.add(id);
      throw err;
    }
    for (const [id, stamp] of next) stamps.set(id, stamp);
    const fresh = groupMessagesBySession(lists.flat());
    const merged = new Map(bySession.value);
    for (const id of ids) {
      const list = fresh.get(id);
      if (list) merged.set(id, list);
      else merged.delete(id);
    }
    bySession.value = merged;
  }

  /** Догнать базу. Вызовы идут по очереди: поздний не затрётся ранним. */
  function refresh(sessions: () => readonly Session[]): Promise<void> {
    const run = queue.then(async () => {
      if (!loaded) await loadAll();
      await loadChanged(sessions());
    });
    queue = run.catch(() => {});
    return run;
  }

  return { allMessages, messagesOf, refresh };
}

export type MessageIndex = ReturnType<typeof useMessageIndex>;
