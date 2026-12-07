/**
 * Серверные сессии Gena: список подключений, выбор сервера, создание
 * и открытие сессий на сервере.
 *
 * Раньше это лежало в ChatView вперемешку с гостевым режимом — он про права
 * уже открытого диалога, поэтому остался там. Здесь только «＋» в шапке:
 * подключения, список сессий сервера и переход в выбранную.
 */
import { ref, type Ref } from "vue";
import type { TranslateFn } from "@/i18n/types";
import type { ServerSession } from "@/lib/server/gena-server";
import type { Agent, GenaServer, Session } from "@/storage/types";
import { listServers } from "@/storage/db";
import { createServerSession, listServerSessions, openServerSession } from "@/lib/server/server-sessions";

export interface ServerSessionDeps {
  /** Текущий диалог: из него берём `agentId` для новой серверной сессии. */
  activeSession: () => Session | null | undefined;
  /** Список моделей — запасной вариант `agentId`, если диалога ещё нет. */
  agents: Ref<Agent[]>;
  /** Перечитать таблицу сессий: серверная создаётся копией локальной. */
  loadSessions: () => Promise<void>;
  /** Открыть диалог по ID — сразу после создания или привязки. */
  openSession: (id: string) => Promise<void>;
  /** Подписи из словаря. */
  t: TranslateFn;
  /**
   * Перенос только что созданного диалога в проект. Передаётся лениво:
   * `useProjects` создаётся позже и ссылается на этот композабл.
   */
  moveDialogToProject?: (payload: { sessionId: string; projectId: string | null }) => Promise<void>;
  /**
   * Выбран «сервер без проекта»: запомнить сервер как контекст нового диалога
   * и открыть пустой экран. Диалог на сервере появится с первой репликой —
   * иначе каждая смена сервера плодила бы пустые «Новый диалог».
   */
  startServerDraft: (serverId: string) => void;
}

/** Текст ошибки для человека: у промисов прилетает что угодно. */
function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useServerSessions(deps: ServerSessionDeps) {
  const { activeSession, agents, loadSessions, openSession, t } = deps;
  /** `agentId` для серверной сессии: модель текущего диалога или первая из списка. */
  const agentIdFor = (): string => activeSession()?.agentId ?? agents.value[0]?.id ?? "";

  /** Подключения Gena: читаются при открытии окна, список меняется в «Подключениях». */
  const servers = ref<GenaServer[]>([]);
  /** Сессии выбранного сервера — для списка в окне. */
  const serverSessions = ref<ServerSession[]>([]);

  /** Окно выбора серверной сессии. */
  const serverDialog = ref(false);
  /** Идёт запрос к серверу: гасит двойные тапы по «Создать» и по строке списка. */
  const serverDialogBusy = ref(false);
  const serverDialogError = ref("");
  /** Выбранное подключение. */
  const serverChoice = ref("");
  /** Строка подсказки в шапке: «нет подключений». */
  const serverNotice = ref("");

  async function loadGenaServers(): Promise<void> {
    servers.value = await listServers();
  }

  async function loadRemoteSessions(): Promise<void> {
    serverDialogBusy.value = true;
    serverDialogError.value = "";
    try {
      serverSessions.value = await listServerSessions(serverChoice.value);
    } catch (e) {
      serverSessions.value = [];
      serverDialogError.value = messageOf(e);
    } finally {
      serverDialogBusy.value = false;
    }
  }

  /** Кнопка «＋ серверная сессия»: нет серверов — подсказка, иначе сразу окно. */
  async function addServerSession(): Promise<void> {
    serverNotice.value = "";
    if (servers.value.length === 0) await loadGenaServers();
    if (servers.value.length === 0) {
      serverNotice.value = t("chat.serverSessionNeedServer");
      return;
    }
    serverChoice.value = servers.value[0].id;
    serverDialog.value = true;
    await loadRemoteSessions();
  }

  /** Сменили подключение в окне — перечитываем его сессии. */
  async function onServerChoice(): Promise<void> {
    await loadRemoteSessions();
  }

  /** Новая сессия на сервере: создаём локальную копию и открываем её. */
  async function newServerSession(): Promise<void> {
    // Двойной тап иначе оставляет на сервере два пустых «Новый диалог».
    if (serverDialogBusy.value) return;
    const agentId = agentIdFor();
    serverDialogBusy.value = true;
    serverDialogError.value = "";
    try {
      const created = await createServerSession(serverChoice.value, t("chat.newDialog"), agentId);
      await loadSessions();
      serverDialog.value = false;
      await openSession(created.id);
    } catch (e) {
      serverDialogError.value = messageOf(e);
    } finally {
      serverDialogBusy.value = false;
    }
  }

  /** Продолжить существующую сессию с сервера. */
  async function openRemoteSession(remoteId: string): Promise<void> {
    // Повторный тап по строке создавал вторую локальную копию того же диалога.
    if (serverDialogBusy.value) return;
    const agentId = agentIdFor();
    serverDialogBusy.value = true;
    serverDialogError.value = "";
    try {
      const session = await openServerSession(serverChoice.value, remoteId, agentId);
      await loadSessions();
      serverDialog.value = false;
      await openSession(session.id);
    } catch (e) {
      serverDialogError.value = messageOf(e);
    } finally {
      serverDialogBusy.value = false;
    }
  }

  /**
   * Новый диалог на сервере. Отдельной кнопки «Серверная сессия» в шапке нет:
   * серверный диалог создаётся выбором серверного проекта (или «сервер без
   * проекта») — тем же действием, что и обычный.
   */
  async function createDialogOnServer(
    serverId: string,
    projectId: string | null = null,
  ): Promise<void> {
    // Защита от двойного тапа: иначе на сервере появляются два пустых диалога.
    if (serverDialogBusy.value) return;
    if (!serverId) {
      serverNotice.value = t("chat.serverSessionNeedServer");
      return;
    }
    const agentId = agentIdFor();
    serverDialogBusy.value = true;
    serverNotice.value = "";
    try {
      const created = await createServerSession(serverId, t("chat.newDialog"), agentId);
      // Серверный проект — сразу кладём копию в проект, иначе останется «без проекта».
      if (projectId && deps.moveDialogToProject) {
        await deps.moveDialogToProject({ sessionId: created.id, projectId });
      }
      await loadSessions();
      await openSession(created.id);
    } catch (e) {
      serverNotice.value = messageOf(e);
    } finally {
      serverDialogBusy.value = false;
    }
  }

  /** Выбор «серверного» пункта в переключателе проектов: список серверов лениво. */
  async function chooseServerDialog(event: {
    serverId: string;
    projectId: string | null;
  }): Promise<void> {
    // Серверный проект: диалог создаётся сразу, он уже принадлежит проекту.
    if (event.projectId) {
      if (servers.value.length === 0) await loadGenaServers();
      if (servers.value.length === 0) {
        serverNotice.value = t("chat.serverSessionNeedServer");
        return;
      }
      await createDialogOnServer(event.serverId, event.projectId);
      return;
    }
    // «Сервер без проекта» — только контекст нового диалога: сама сессия
    // появится на сервере при первой реплике.
    if (servers.value.length === 0) await loadGenaServers();
    if (servers.value.length === 0) {
      serverNotice.value = t("chat.serverSessionNeedServer");
      return;
    }
    deps.startServerDraft(event.serverId);
  }

  return {
    servers,
    serverSessions,
    serverDialog,
    serverDialogBusy,
    serverDialogError,
    serverChoice,
    serverNotice,
    loadGenaServers,
    loadRemoteSessions,
    addServerSession,
    onServerChoice,
    newServerSession,
    createDialogOnServer,
    chooseServerDialog,
    openRemoteSession,
  };
}
