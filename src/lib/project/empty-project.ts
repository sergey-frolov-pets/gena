/**
 * Подпись контекста пустого диалога.
 *
 * Показывается над «Сообщений пока нет», пока в диалоге нет ни одного
 * сообщения: «Проект «Имя» · Сервер «Имя»». Проект берётся не только из
 * сессии, но и из выбора в шапке — пока диалога нет, первая реплика уйдёт
 * именно в выбранный проект. Серверная сессия без проекта показывает сервер,
 * а не «Без проекта»: «Без проекта» остаётся только для локального диалога.
 */
import { colorOfProject } from "@/lib/project/project-color";
import type { GenaServer, Session, Project } from "@/domain/session";

export interface EmptyContextLabel {
  /** Проект диалога: цвет метки и имя; `null` — диалог вне проекта. */
  project: { name: string; color: string } | null;
  /** Имя сервера, на котором лежит диалог; пустая строка — диалог локальный. */
  server: string;
}

/** Что показывать в подписи: ничего не значит «Без проекта». */
export function emptyContextLabel(
  projects: readonly Project[],
  servers: readonly GenaServer[],
  session: Pick<Session, "projectId" | "serverRef"> | undefined | null,
  /** Проект, выбранный в шапке для нового диалога. */
  draftProjectId?: string | null,
  /** Сервер, выбранный в шапке для нового диалога («сервер без проекта»). */
  draftServerId?: string | null,
): EmptyContextLabel {
  const projectId = session?.projectId ?? draftProjectId ?? "";
  const project = projectId ? projects.find((item) => item.id === projectId) : undefined;
  const name = project?.name.trim();

  // `session.serverId` — id диалога на сервере, а не подключение: имя сервера
  // ищется по `serverRef`. Черновик берёт сервер из шапки.
  const serverId = project?.serverId || session?.serverRef || draftServerId || "";
  const server = serverId
    ? (servers.find((item) => item.id === serverId)?.name ?? "").trim()
    : "";

  return {
    project: project && name ? { name, color: colorOfProject(project) } : null,
    server,
  };
}
