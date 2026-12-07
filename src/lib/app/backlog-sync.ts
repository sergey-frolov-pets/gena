/**
 * Синхронизация беклога проекта: устройство (IndexedDB) ↔ сервер Gena.
 *
 * Канон сущности проекта живёт в рабочем пространстве агента
 * (`projects/<slug>/BACKLOG.md`); сервер и устройство — две реплики. Решает
 * база: `backlogBase` — текст на момент последней удачной синхронизации.
 * Ушла от базы одна сторона — её и берём; ушли обе — показываем дифф и
 * спрашиваем Сергея, а не выбираем за него.
 */
import { ref } from "vue";
import { clientFor, GenaServerError } from "@/lib/server/gena-server";
import { getServer, listProjects, putProject } from "@/storage/db";
import type { Project } from "@/storage/types";

export type BacklogAction = "same" | "push" | "pull" | "conflict";

export interface BacklogState {
  text: string;
  /** Текст на момент последней синхронизации; undefined — базы ещё нет. */
  base?: string;
}

/** Что делать с двумя репликами беклога. Чистая функция — тестируется без IndexedDB. */
export function decideBacklog(local: BacklogState, remote: BacklogState): BacklogAction {
  const mine = local.text.trim();
  const theirs = remote.text.trim();
  const base = local.base?.trim();
  if (mine === theirs) return "same";
  // Базы нет: обе стороны правились независимо — угадывать нельзя.
  if (base === undefined) return "conflict";
  const mineMoved = mine !== base;
  const theirsMoved = theirs !== base;
  if (mineMoved && theirsMoved) return "conflict";
  if (mineMoved) return "push";
  if (theirsMoved) return "pull";
  return "same";
}

/** Дифф по строкам: что добавилось и что исчезло. Нужен для окна выбора. */
export interface BacklogDiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/**
 * Построчный дифф (LCS). Беклоги короткие — квадратичный алгоритм уместен,
 * а внешняя зависимость ради него не нужна.
 */
export function diffBacklogLines(from: string, to: string): BacklogDiffLine[] {
  const a = from.split("\n");
  const b = to.split("\n");
  const rows = a.length;
  const cols = b.length;
  const lcs: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: BacklogDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ kind: "removed", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "added", text: b[j] });
      j += 1;
    }
  }
  while (i < rows) out.push({ kind: "removed", text: a[i++] });
  while (j < cols) out.push({ kind: "added", text: b[j++] });
  return out;
}

/** Расхождение, ждущее решения: обе стороны ушли от базы. */
export interface BacklogConflict {
  projectId: string;
  /** Текст на устройстве. */
  local: string;
  /** Текст на сервере. */
  remote: string;
  remoteAt: number;
}

/** Открытые расхождения по id проекта. Реактивно: модалка показывает баннер. */
export const backlogConflicts = ref<Record<string, BacklogConflict>>({});

function setConflict(conflict: BacklogConflict | null, projectId: string): void {
  const next = { ...backlogConflicts.value };
  if (conflict) next[projectId] = conflict;
  else delete next[projectId];
  backlogConflicts.value = next;
}

async function projectWithServer(
  id: string,
): Promise<{ project: Project; client: Awaited<ReturnType<typeof clientFor>> } | null> {
  const projects = await listProjects();
  const project = projects.find((item) => item.id === id);
  if (!project?.serverId || !project.remoteId) return null;
  const server = await getServer(project.serverId);
  if (!server) return null;
  try {
    return { project, client: await clientFor(server) };
  } catch {
    return null;
  }
}

/**
 * Отправить беклог на сервер. Возвращает false при расхождении: вызывающий
 * покажет выбор версий.
 */
export async function pushProjectBacklog(id: string): Promise<boolean> {
  const found = await projectWithServer(id);
  if (!found) return true;
  const { project, client } = found;
  const text = project.backlog?.trim() ?? "";
  try {
    const remote = await client.patchProject(project.remoteId!, {
      backlog: text,
      // Без времени сервер считает правку «сейчас»: так старый офлайн-черновик
      // без отметки всё равно не перетрёт более свежую серверную версию молча.
      backlogAt: project.backlogAt ?? 0,
    });
    project.backlog = text || undefined;
    project.backlogBase = text;
    project.backlogAt = remote.backlogAt ?? project.backlogAt;
    await putProject(project);
    setConflict(null, id);
    return true;
  } catch (error) {
    if (error instanceof GenaServerError && error.status === 409) return false;
    throw error;
  }
}

/** Забрать серверный беклог. */
export async function pullProjectBacklog(id: string): Promise<void> {
  const found = await projectWithServer(id);
  if (!found) return;
  const { project, client } = found;
  const remote = await client.getProject(project.remoteId!);
  const text = (remote.backlog ?? "").trim();
  project.backlog = text || undefined;
  project.backlogBase = text;
  project.backlogAt = remote.backlogAt || project.backlogAt;
  await putProject(project);
  setConflict(null, id);
}

/**
 * Сверить реплики перед работой с проектом. Результат — что сделали:
 * `pulled` (забрали серверный текст), `pushed`, `conflict` или `same`.
 */
export type BacklogCheckResult = BacklogAction | "pulled" | "pushed" | "skipped";

export async function checkProjectBacklog(id: string): Promise<BacklogCheckResult> {
  const found = await projectWithServer(id);
  if (!found) return "skipped";
  const { project, client } = found;
  let remote;
  try {
    remote = await client.getProject(project.remoteId!);
  } catch {
    return "skipped";
  }
  const remoteText = (remote.backlog ?? "").trim();
  const action = decideBacklog(
    { text: project.backlog ?? "", base: project.backlogBase },
    { text: remoteText, base: project.backlogBase },
  );
  if (action === "pull") {
    project.backlog = remoteText || undefined;
    project.backlogBase = remoteText;
    project.backlogAt = remote.backlogAt || project.backlogAt;
    await putProject(project);
    setConflict(null, id);
    return "pulled";
  }
  if (action === "push") {
    const ok = await pushProjectBacklog(id);
    return ok ? "pushed" : "conflict";
  }
  if (action === "same") {
    // Тексты совпали — фиксируем базу, чтобы следующий дифф был точным.
    if (project.backlogBase !== remoteText) {
      project.backlogBase = remoteText;
      await putProject(project);
    }
    setConflict(null, id);
    return "same";
  }
  setConflict(
    {
      projectId: id,
      local: project.backlog?.trim() ?? "",
      remote: remoteText,
      remoteAt: remote.backlogAt || Date.now(),
    },
    id,
  );
  return "conflict";
}

/** Решение Сергея по расхождению: оставить своё или взять серверное. */
export async function resolveBacklogConflict(
  projectId: string,
  choice: "local" | "server",
): Promise<void> {
  const conflict = backlogConflicts.value[projectId];
  if (!conflict) return;
  if (choice === "server") {
    const found = await projectWithServer(projectId);
    if (!found) return;
    const { project } = found;
    project.backlog = conflict.remote || undefined;
    project.backlogBase = conflict.remote;
    project.backlogAt = conflict.remoteAt;
    await putProject(project);
    setConflict(null, projectId);
    return;
  }
  const found = await projectWithServer(projectId);
  if (!found) return;
  const { project } = found;
  // Своё — значит поверх серверного, с текущим временем.
  project.backlogAt = Date.now();
  await putProject(project);
  const ok = await pushProjectBacklog(projectId);
  if (!ok) {
    // Кто-то успел записать ещё свежее — показываем новое расхождение.
    await checkProjectBacklog(projectId);
  }
}
