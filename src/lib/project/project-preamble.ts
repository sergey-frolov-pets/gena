/**
 * Преамбула проекта для первого хода нового диалога.
 *
 * Собирает готовые части контекста из настроек проекта: ручной контекст,
 * саммари (если галочка и текст есть) и беклог (если галочка). Сеть не
 * трогает — только то, что уже лежит на проекте.
 */

import type { ContextPart } from "@/lib/context/context-bridge";
import type { Project } from "@/storage/types";

/** Настройки подстановки — поля проекта, влияющие на первый ход. */
export type ProjectInject = Pick<
  Project,
  "id" | "name" | "context" | "backlog" | "summary" | "injectSummary" | "injectBacklog"
>;

/**
 * Части контекста для первого сообщения в диалоге проекта.
 * Пустой список — подставлять нечего (нет текста или галочки выключены).
 */
export function projectPreambleParts(project: ProjectInject | null | undefined): ContextPart[] {
  if (!project) return [];
  const parts: ContextPart[] = [];
  const context = project.context?.trim();
  if (context) {
    parts.push({
      kind: "project",
      mode: "full",
      title: `${project.name || "проект"} · контекст`,
      body: context,
    });
  }
  if (project.injectSummary) {
    const summary = project.summary?.text?.trim();
    if (summary) {
      parts.push({
        kind: "project",
        mode: "summary",
        title: project.name || "проект",
        body: summary,
      });
    }
  }
  if (project.injectBacklog) {
    const backlog = project.backlog?.trim();
    if (backlog) {
      parts.push({
        kind: "project",
        mode: "full",
        title: `${project.name || "проект"} · беклог`,
        body: backlog,
      });
    }
  }
  return parts;
}

/**
 * Склеивает преамбулу проекта с частями из чипов композера.
 * Саммари того же проекта, уже приложенное чипом, не дублируем.
 */
export function mergeProjectPreamble(
  preamble: ContextPart[],
  chips: ContextPart[],
): ContextPart[] {
  if (preamble.length === 0) return chips;
  const hasChipSummary = chips.some((part) => part.kind === "project" && part.mode === "summary");
  const extra = preamble.filter((part) => !(hasChipSummary && part.mode === "summary"));
  return [...extra, ...chips];
}
