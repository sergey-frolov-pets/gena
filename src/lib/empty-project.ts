/**
 * Подпись контекста пустого диалога.
 *
 * Показывается над «Сообщений пока нет», пока в сессии нет ни одного
 * сообщения: «Проект «Имя» · Сервер «Имя»». Диалог без проекта получает
 * явное «Без проекта», чтобы не гадать, куда попадёт первая реплика.
 * Проект мог быть удалён на другом устройстве — тогда просто «Без проекта».
 */
import { colorOfProject } from "@/lib/project-color";
import type { GenaServer, Session, Project } from "@/domain/session";

export interface EmptyContextLabel {
  /** Проект диалога: цвет метки и имя; `null` — диалог вне проекта. */
  project: { name: string; color: string } | null;
  /** Имя сервера, на котором лежит диалог; пустая строка — диалог локальный. */
  server: string;
}

export function emptyContextLabel(
  projects: readonly Project[],
  servers: readonly GenaServer[],
  session: Pick<Session, "projectId" | "serverId" | "serverRef"> | undefined | null,
): EmptyContextLabel {
  const serverId = session?.serverId || session?.serverRef || "";
  const server = serverId
    ? (servers.find((item) => item.id === serverId)?.name ?? "").trim()
    : "";

  const projectId = session?.projectId;
  const project = projectId ? projects.find((item) => item.id === projectId) : undefined;
  const name = project?.name.trim();

  return {
    project: project && name ? { name, color: colorOfProject(project) } : null,
    server,
  };
}
