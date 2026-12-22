/**
 * Роли канала: справочник проекта, места участников и очередь хода.
 *
 * Одна модель, агент или человек может держать несколько ролей.
 * Человек в роли остаётся участником и может поставить на роль свою модель.
 */

export interface ProjectRole {
  id: string;
  name: string;
}

export interface ChannelRoleSeat {
  roleId: string;
  roleName: string;
  memberIds: string[];
}

export interface RoleDelegate {
  personId: string;
  roleId: string;
  memberId: string;
}

export interface ChannelWorkflowScript {
  order: string[];
}

/** Скрипт очереди ролей. Пустая строка или битый JSON — очереди нет. */
export function parseWorkflowScript(raw: string | undefined): ChannelWorkflowScript | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as { order?: unknown };
    if (!Array.isArray(parsed.order)) return null;
    const order = parsed.order.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return order.length > 0 ? { order } : null;
  } catch {
    return null;
  }
}

export function workflowScriptText(order: readonly string[]): string {
  return JSON.stringify({ order: [...order] });
}

/** Кто говорит за роль: сначала модель человека, иначе первый исполнитель. */
export function roleSpeaker(
  roleId: string,
  seats: readonly ChannelRoleSeat[],
  delegates: readonly RoleDelegate[],
): string | null {
  const delegated = delegates.find((item) => item.roleId === roleId)?.memberId?.trim();
  if (delegated) return delegated;
  const seat = seats.find((item) => item.roleId === roleId);
  const member = seat?.memberIds.find((id) => id.trim());
  return member ?? null;
}

/** Следующий говорящий по числу уже данных ответов модели. */
export function nextQueueSpeaker(
  script: ChannelWorkflowScript | null,
  seats: readonly ChannelRoleSeat[],
  delegates: readonly RoleDelegate[],
  assistantTurns: number,
): string | null {
  if (!script || script.order.length === 0) return null;
  const index = Math.max(0, assistantTurns) % script.order.length;
  return roleSpeaker(script.order[index]!, seats, delegates);
}

/** Порядок ролей из стрелок mermaid: имена узлов ищутся среди ролей канала. */
export function roleOrderFromDiagram(diagram: string, seats: readonly ChannelRoleSeat[]): string[] {
  const names = new Map(seats.map((seat) => [seat.roleName.trim().toLowerCase(), seat.roleId]));
  const order: string[] = [];
  const edge = /([^\n\->]+?)\s*--+>+\s*([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = edge.exec(diagram))) {
    for (const raw of [match[1], match[2]]) {
      const name = raw.replace(/[\[\]()"]/g, "").trim().toLowerCase();
      const roleId = names.get(name);
      if (roleId && !order.includes(roleId)) order.push(roleId);
    }
  }
  if (order.length > 0) return order;
  return seats.map((seat) => seat.roleId);
}

export function extractMermaid(reply: string): string {
  const fence = reply.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fence?.[1]?.trim()) return fence[1].trim();
  const start = reply.search(/^(flowchart|graph)\s/im);
  if (start >= 0) return reply.slice(start).trim();
  return "";
}

/** Текст правил для промпта агента. */
export function workflowPromptText(input: {
  seats: readonly ChannelRoleSeat[];
  workflowText: string;
  diagram: string;
  order: readonly string[];
}): string {
  const roles = input.seats
    .map((seat) => `${seat.roleName}: ${seat.memberIds.join(", ") || "—"}`)
    .join("\n");
  const queue = input.order
    .map((roleId) => input.seats.find((seat) => seat.roleId === roleId)?.roleName || roleId)
    .join(" → ");
  return [
    "Роли канала:",
    roles,
    input.workflowText.trim() ? `Порядок работы:\n${input.workflowText.trim()}` : "",
    input.diagram.trim() ? `Схема:\n${input.diagram.trim()}` : "",
    queue ? `Очередь ролей: ${queue}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Человек садится на роль канала и остаётся в составе. */
export function seatMember(
  seats: readonly ChannelRoleSeat[],
  roleId: string,
  roleName: string,
  memberId: string,
): ChannelRoleSeat[] {
  const next = seats.map((seat) => ({ ...seat, memberIds: [...seat.memberIds] }));
  const found = next.find((seat) => seat.roleId === roleId);
  if (found) {
    if (!found.memberIds.includes(memberId)) found.memberIds.push(memberId);
    return next;
  }
  next.push({ roleId, roleName, memberIds: [memberId] });
  return next;
}

export function fallbackDiagram(seats: readonly ChannelRoleSeat[]): string {
  if (seats.length === 0) return "flowchart TD\n  empty[Нет ролей]";
  const lines = ["flowchart TD"];
  for (let index = 0; index < seats.length; index += 1) {
    const seat = seats[index]!;
    const node = `r${index}[${seat.roleName}]`;
    if (index === 0) lines.push(`  ${node}`);
    else lines.push(`  r${index - 1} --> ${node}`);
  }
  return lines.join("\n");
}
