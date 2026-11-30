/**
 * Подпись пустого диалога проекта.
 *
 * Показывается над «Сообщений пока нет», пока в сессии нет ни одного
 * сообщения: «Проект «Имя»» с цветной меткой проекта. Проект мог быть
 * удалён на другом устройстве — тогда подписи нет, а не пустой кружок.
 */
import { colorOfProject } from "@/lib/project-color";
import type { Session, Project } from "@/storage/types";

export interface EmptyProjectLabel {
  name: string;
  color: string;
}

export function emptyProjectLabel(
  projects: readonly Project[],
  session: Pick<Session, "projectId"> | undefined | null,
): EmptyProjectLabel | null {
  const id = session?.projectId;
  if (!id) return null;
  const project = projects.find((item) => item.id === id);
  const name = project?.name.trim();
  if (!project || !name) return null;
  return { name, color: colorOfProject(project) };
}
