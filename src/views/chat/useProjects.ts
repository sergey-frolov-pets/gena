/**
 * Проекты: список для шапки, активный проект, создание и удаление.
 *
 * Проект — надстройка над диалогами: сам чат работает и без них. Отсюда
 * приходят счётчики для шапки, подпись пустого диалога, окно создания и
 * подтверждение удаления. Диалог при смене проекта открывается заново —
 * черновик целевого проекта поднимет `newSession`.
 */
import { computed, onMounted, ref, watch, type Ref } from "vue";
import {
  activeProjectId,
  loadSessions,
  sessions,
  setActiveProject,
  setActiveServer,
} from "@/lib/app/store";
import { listProjects, listSessions } from "@/storage/db";
import {
  addSessionToProject,
  countByProject,
  createProject,
  createServerProject,
  deleteRemoteProject,
  migrateProjectLinks,
  pullServerProjects,
  removeProject,
  removeSessionFromProject,
  syncProjectToServer,
  updateProject,
} from "@/lib/project/projects";
import { emptyContextLabel } from "@/lib/project/empty-project";
import { shouldStartDraft } from "@/domain/draft-session";
import { deleteServerSessionsRemote } from "@/lib/server/server-sessions";
import {
  backlogConflicts,
  checkProjectBacklog,
  pushProjectBacklog,
  resolveBacklogConflict,
} from "@/lib/app/backlog-sync";
import { describeError } from "@/lib/app/errors";
import { projectScope } from "@/lib/project/project-scope";
import type { TranslateFn } from "@/i18n/types";
import type { GenaServer, Project, Session } from "@/storage/types";

export interface ProjectDeps {
  /** Открытый диалог; нужен, чтобы понять, остаёмся мы на месте или нет. */
  activeSession: () => Session | undefined;
  /** Новый диалог в активном проекте. */
  newSession: () => void;
  /** Подписи из словаря (подтверждение удаления собирается из ключей). */
  t: TranslateFn;
  /** Подписи пустого диалога: подключения Gena для серверных проектов. */
  servers: Ref<GenaServer[]>;
  /** Проект чипа: проект открытого диалога, иначе выбранный в шапке. */
  chatProjectId: () => string | null;
  /** Сервер черновика: «сервер без проекта», выбранный в шапке. */
  chatServerId: () => string | null;
  /** Закрыть вкладку удалённого диалога. */
  forgetTab: (id: string) => void;
  /** Убрать ждавшие реплики удалённого диалога из очереди. */
  dropQueuedForSession: (id: string) => void;
  notice: (text: string, ttl?: number) => void;
}

export type ProjectDraft = {
  name: string;
  color: string;
  description: string;
  context: string;
  backlog: string;
  injectSummary: boolean;
  injectBacklog: boolean;
  roles?: { id: string; name: string }[];
  /** Куда создать: пусто — локально, иначе id подключения Gena. */
  serverId?: string | null;
};

export function useProjects(deps: ProjectDeps) {
  /** Проекты для шапки: список и число диалогов в каждом. */
  const headerProjects = ref<Project[]>([]);
  const headerCounts = ref<Record<string, number>>({});
  const headerLoose = ref(0);

  /** Подпись пустого диалога: проект и сервер, куда уйдёт первая реплика. */
  const emptyContext = computed(() =>
    emptyContextLabel(
      headerProjects.value,
      deps.servers.value,
      deps.activeSession(),
      deps.chatProjectId(),
      deps.chatServerId(),
    ),
  );

  /** Модалка проекта: null — создаём, иначе правим выбранный. */
  const projectModalOpen = ref(false);
  const projectEditing = ref<Project | null>(null);
  /** Проект, удаление которого ждёт подтверждения. */
  const confirmProjectDelete = ref<Project | null>(null);
  /**
   * Владелец / гость с полным доступом: в модалке можно создать проект на
   * сервере и удалить серверный. Ограниченный гость — только локальные поля.
   */
  const projectCanManageRemote = ref(true);

  async function refreshProjectScope(): Promise<void> {
    try {
      projectCanManageRemote.value = (await projectScope()).manage;
    } catch {
      projectCanManageRemote.value = true;
    }
  }

  async function refreshHeaderProjects(): Promise<void> {
    try {
      await pullServerProjects();
    } catch {
      // Серверы молчат — показываем то, что уже лежит локально.
    }
    const [projects, allSessions] = await Promise.all([listProjects(), listSessions()]);
    headerProjects.value = projects;
    const { counts, loose } = countByProject(allSessions);
    headerCounts.value = counts;
    headerLoose.value = loose;
  }

  /**
   * Проекты на старте: миграция старых привязок и проверка активного проекта.
   * Ошибка не должна блокировать чат — проекты это надстройка над сессиями.
   */
  async function prepareProjects(): Promise<void> {
    try {
      await migrateProjectLinks();
      await refreshProjectScope();
      await refreshHeaderProjects();
      const id = activeProjectId.value;
      if (id && !headerProjects.value.some((project) => project.id === id)) setActiveProject(null);
      // Серверные проекты сверяем по одному: сеть может быть медленной,
      // а чат должен открываться сразу.
      for (const project of headerProjects.value) {
        if (project.remoteId) void syncBacklog(project.id);
      }
    } catch {
      // Проекты недоступны — чат работает без них, история покажет свою ошибку.
    }
  }

  /**
   * Переключение проекта в шапке: выбранный проект сразу становится контекстом
   * для новых диалогов. Открытый диалог из другого проекта сменяем экраном
   * «Новый диалог» — иначе выбранный проект молча оставался бы только фильтром.
   */
  function selectProject(id: string | null): void {
    const current = deps.activeSession();
    const startDraft = shouldStartDraft(current?.projectId ?? null, id, Boolean(current));
    setActiveProject(id);
    // «Без проекта» в меню — локальный контекст: серверный черновик снимаем.
    if (id === null) setActiveServer(null);
    // Пустой экран уже готов, диалог того же проекта — остаёмся, иначе новый.
    if (startDraft) deps.newSession();
  }

  function openProjectCreate(): void {
    projectEditing.value = null;
    projectModalOpen.value = true;
    void refreshProjectScope();
  }

  function openProjectEditById(id: string): void {
    projectEditing.value = headerProjects.value.find((item) => item.id === id) ?? null;
    projectModalOpen.value = true;
    void refreshProjectScope();
    void syncBacklog(id);
  }

  function openProjectEdit(): void {
    if (activeProjectId.value) openProjectEditById(activeProjectId.value);
    else openProjectCreate();
  }

  async function saveProject(draft: ProjectDraft): Promise<void> {
    try {
      if (projectEditing.value) {
        const id = projectEditing.value.id;
        await updateProject(id, draft);
        // Имя и состав зеркалим на сервер; цвет/описание/беклог — только локально.
        if (projectEditing.value.serverId && projectCanManageRemote.value) {
          const ok = await syncProjectToServer(id);
          if (!ok) deps.notice(deps.t("project.syncFailed"), 5000);
        }
      } else if (draft.serverId && projectCanManageRemote.value) {
        const created = await createServerProject(draft.serverId, draft.name);
        await updateProject(created.id, {
          ...draft,
          backlog: draft.backlog || undefined,
        });
        setActiveProject(created.id);
        deps.newSession();
      } else {
        const created = await createProject(draft.name);
        await updateProject(created.id, {
          ...draft,
          backlog: draft.backlog || undefined,
        });
        setActiveProject(created.id);
        deps.newSession();
      }
      const savedId = projectEditing.value?.id;
      projectModalOpen.value = false;
      projectEditing.value = null;
      await refreshHeaderProjects();
      // Изменение беклога сразу уезжает на сервер, если он доступен.
      if (savedId) {
        try {
          await pushProjectBacklog(savedId);
        } catch {
          // Сервер молчит — текст остался на устройстве, отправим при сверке.
        }
      }
    } catch (error) {
      deps.notice(describeError(error));
    }
  }

  /**
   * Перенос диалога в проект из меню строки истории: сначала привязываем к
   * целевому, потом отпускаем прежний проект. Снятие старой привязки после
   * добавления — чтобы диалог ни на миг не остался без проекта при сбое.
   */
  async function moveDialogToProject(payload: {
    sessionId: string;
    projectId: string | null;
  }): Promise<void> {
    const session = sessions.value.find((item) => item.id === payload.sessionId);
    const from = session?.projectId ?? null;
    if (from === payload.projectId) return;
    try {
      if (payload.projectId) await addSessionToProject(payload.projectId, payload.sessionId);
      if (from) await removeSessionFromProject(from, payload.sessionId);
      await loadSessions();
      await refreshHeaderProjects();
    } catch (error) {
      deps.notice(describeError(error));
    }
  }

  /** «Удалить вместе с диалогами» — по умолчанию выключено, диалоги остаются. */
  const projectDeleteChats = ref(false);
  /** «Удалить и на сервере» — только когда среди диалогов есть серверные, где мы инициатор. */
  const projectDeleteServerChats = ref(false);

  /** Диалоги проекта: сколько их и есть ли среди них серверные «свои». */
  const projectDeleteInfo = computed(() => {
    const project = confirmProjectDelete.value;
    const own = project ? sessions.value.filter((session) => session.projectId === project.id) : [];
    return {
      count: own.length,
      server: own.some((session) => Boolean(session.serverId) && Boolean(session.serverOwned)),
    };
  });

  /** Текст подтверждения меняется вместе с галочкой: что именно уйдёт. */
  const projectDeleteText = computed(() => {
    const name = confirmProjectDelete.value?.name ?? "";
    const count = projectDeleteInfo.value.count;
    if (!projectDeleteChats.value) return deps.t("project.deleteMessage", { name });
    if (projectDeleteServerChats.value) {
      return deps.t("project.deleteMessageWithChatsServer", { name, count });
    }
    return deps.t("project.deleteMessageWithChats", { name, count });
  });

  function askProjectDelete(id: string): void {
    projectModalOpen.value = false;
    projectDeleteChats.value = false;
    projectDeleteServerChats.value = false;
    confirmProjectDelete.value = headerProjects.value.find((item) => item.id === id) ?? null;
  }

  async function confirmProjectRemoval(): Promise<void> {
    const project = confirmProjectDelete.value;
    const withChats = projectDeleteChats.value;
    confirmProjectDelete.value = null;
    projectDeleteChats.value = false;
    projectDeleteServerChats.value = false;
    if (!project) return;
    try {
      const doomed = withChats
        ? sessions.value.filter((session) => session.projectId === project.id)
        : [];
      const removedIds = doomed.map((session) => session.id);
      // Сервер первым: если он недоступен, локальные копии всё равно уходят.
      // Чужие серверные диалоги (не мы инициатор) остаются — их не трогаем.
      const failedRemote =
        withChats && projectDeleteServerChats.value
          ? (await deleteServerSessionsRemote(doomed)).failed
          : 0;
      // Сам проект на сервере — отдельно от диалогов: иначе папка останется
      // у других устройств, даже когда локально её уже нет.
      let projectRemoteFailed = false;
      if (project.serverId && project.remoteId) {
        projectRemoteFailed = !(await deleteRemoteProject(project));
      }
      await removeProject(project.id, { withSessions: withChats });
      if (removedIds.length > 0) {
        // Диалогов больше нет: закрываем их вкладки и убираем ждавшие реплики.
        for (const sessionId of removedIds) {
          deps.forgetTab(sessionId);
          deps.dropQueuedForSession(sessionId);
        }
        await loadSessions();
      }
      if (activeProjectId.value === project.id) {
        setActiveProject(null);
        if (!deps.activeSession() || removedIds.includes(deps.activeSession()?.id ?? "")) {
          deps.newSession();
        }
      }
      if (failedRemote > 0) {
        deps.notice(deps.t("project.deleteServerPartial", { count: failedRemote }), 6000);
      } else if (projectRemoteFailed) {
        deps.notice(deps.t("project.deleteRemoteFailed"), 6000);
      }
      await refreshHeaderProjects();
    } catch (error) {
      deps.notice(describeError(error));
    }
  }

  // Привязка диалога к проекту меняется в других местах — счётчики в шапке
  // пересобираем по факту.
  watch(
    () => sessions.value.map((session) => session.id + ":" + (session.projectId ?? "")).join(","),
    () => {
      void refreshHeaderProjects();
    },
  );

  onMounted(() => {
    // Старые записи приводим к канону `session.projectId`, активный проект
    // проверяем — удалённый не должен оставаться в шапке.
    void prepareProjects();
  });

  /**
   * Сверка беклога с сервером: при открытии проекта и после сохранения.
   * Ошибки сети не мешают — беклог локальный, синхронизация догонит.
   */
  async function syncBacklog(id: string | null | undefined): Promise<void> {
    if (!id) return;
    try {
      await checkProjectBacklog(id);
    } catch {
      // Сервер недоступен — работаем с устройством, повторим позже.
    }
    await refreshHeaderProjects();
    if (projectEditing.value?.id === id) {
      projectEditing.value = headerProjects.value.find((item) => item.id === id) ?? projectEditing.value;
    }
  }

  /** Решение Сергея по расхождению беклога в модалке. */
  async function resolveBacklog(choice: "local" | "server"): Promise<void> {
    const id = projectEditing.value?.id;
    if (!id) return;
    try {
      await resolveBacklogConflict(id, choice);
      await refreshHeaderProjects();
      projectEditing.value = headerProjects.value.find((item) => item.id === id) ?? projectEditing.value;
    } catch (error) {
      deps.notice(describeError(error));
    }
  }

  return {
    headerProjects,
    headerCounts,
    headerLoose,
    emptyContext,
    projectModalOpen,
    projectEditing,
    projectCanManageRemote,
    confirmProjectDelete,
    projectDeleteChats,
    projectDeleteServerChats,
    projectDeleteInfo,
    projectDeleteText,
    refreshHeaderProjects,
    selectProject,
    openProjectCreate,
    openProjectEditById,
    openProjectEdit,
    saveProject,
    moveDialogToProject,
    askProjectDelete,
    confirmProjectRemoval,
    backlogConflicts,
    resolveBacklog,
  };
}

export type ProjectsApi = ReturnType<typeof useProjects>;
