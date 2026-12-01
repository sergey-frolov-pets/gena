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
} from "@/lib/store";
import { listProjects, listSessions } from "@/storage/db";
import {
  addSessionToProject,
  countByProject,
  createProject,
  migrateProjectLinks,
  removeProject,
  removeSessionFromProject,
  updateProject,
} from "@/lib/projects";
import { emptyProjectLabel } from "@/lib/empty-project";
import { describeError } from "@/lib/errors";
import type { Project, Session } from "@/storage/types";

export interface ProjectDeps {
  /** Шит истории: «Все проекты» открывает его. */
  historyOpen: Ref<boolean>;
  /** Открытый диалог; нужен, чтобы понять, остаёмся мы на месте или нет. */
  activeSession: () => Session | undefined;
  /** Новый диалог в активном проекте. */
  newSession: () => void;
  notice: (text: string, ttl?: number) => void;
}

export type ProjectDraft = { name: string; color: string; description: string; context: string };

export function useProjects(deps: ProjectDeps) {
  /** Проекты для шапки: список и число диалогов в каждом. */
  const headerProjects = ref<Project[]>([]);
  const headerCounts = ref<Record<string, number>>({});
  const headerLoose = ref(0);

  /** Подпись пустого диалога: проект и его цвет, если диалог входит в проект. */
  const emptyProject = computed(() => emptyProjectLabel(headerProjects.value, deps.activeSession()));

  /** Модалка проекта: null — создаём, иначе правим выбранный. */
  const projectModalOpen = ref(false);
  const projectEditing = ref<Project | null>(null);
  /** Проект, удаление которого ждёт подтверждения. */
  const confirmProjectDelete = ref<Project | null>(null);

  async function refreshHeaderProjects(): Promise<void> {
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
      await refreshHeaderProjects();
      const id = activeProjectId.value;
      if (id && !headerProjects.value.some((project) => project.id === id)) setActiveProject(null);
    } catch {
      // Проекты недоступны — чат работает без них, история покажет свою ошибку.
    }
  }

  /**
   * Переключение проекта: если открытый диалог из другого проекта — уходим в
   * «новый диалог», который поднимет черновик выбранного проекта.
   */
  function selectProject(id: string | null): void {
    if (id === activeProjectId.value) return;
    setActiveProject(id);
    const current = deps.activeSession();
    if (current && (current.projectId ?? null) === id) return;
    deps.newSession();
  }

  function openAllProjects(): void {
    deps.historyOpen.value = true;
  }

  function openProjectCreate(): void {
    projectEditing.value = null;
    projectModalOpen.value = true;
  }

  function openProjectEditById(id: string): void {
    projectEditing.value = headerProjects.value.find((item) => item.id === id) ?? null;
    projectModalOpen.value = true;
  }

  function openProjectEdit(): void {
    if (activeProjectId.value) openProjectEditById(activeProjectId.value);
    else openProjectCreate();
  }

  async function saveProject(draft: ProjectDraft): Promise<void> {
    try {
      if (projectEditing.value) {
        await updateProject(projectEditing.value.id, draft);
      } else {
        const created = await createProject(draft.name);
        await updateProject(created.id, draft);
        setActiveProject(created.id);
        deps.newSession();
      }
      projectModalOpen.value = false;
      projectEditing.value = null;
      await refreshHeaderProjects();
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

  function askProjectDelete(id: string): void {
    projectModalOpen.value = false;
    confirmProjectDelete.value = headerProjects.value.find((item) => item.id === id) ?? null;
  }

  async function confirmProjectRemoval(): Promise<void> {
    const project = confirmProjectDelete.value;
    confirmProjectDelete.value = null;
    if (!project) return;
    try {
      await removeProject(project.id);
      if (activeProjectId.value === project.id) {
        setActiveProject(null);
        deps.newSession();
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

  return {
    headerProjects,
    headerCounts,
    headerLoose,
    emptyProject,
    projectModalOpen,
    projectEditing,
    confirmProjectDelete,
    refreshHeaderProjects,
    selectProject,
    openAllProjects,
    openProjectCreate,
    openProjectEditById,
    openProjectEdit,
    saveProject,
    moveDialogToProject,
    askProjectDelete,
    confirmProjectRemoval,
  };
}

export type ProjectsApi = ReturnType<typeof useProjects>;
