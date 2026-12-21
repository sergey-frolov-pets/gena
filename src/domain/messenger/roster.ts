/**
 * Состав места и комнаты: люди, модели и агенты.
 *
 * Пока людей в клиенте нет, владелец места на этом устройстве — сам
 * пользователь. Гость сервера остаётся участником. Переписку с людьми
 * состав не открывает.
 */

import type { Protocol } from "@/domain/agent";
import type { MemberKind, MemberStatus, Membership } from "./member";
import { canAddPerson } from "./member";

export const LOCAL_PERSON_ID = "person:local";

export type ContactKind = "model" | "agent";

export interface RosterAgent {
  id: string;
  name: string;
  protocol?: Protocol;
}

export interface RosterPerson {
  id: string;
  name: string;
  status: MemberStatus;
  role?: string;
}

export interface RosterRow {
  id: string;
  kind: MemberKind;
  name: string;
  status: MemberStatus | null;
  role?: string;
}

/** Модель — подключение к LLM. Агент — свой HTTP или Pico. */
export function contactKindOf(protocol: Protocol | undefined): ContactKind {
  if (protocol === "openai" || protocol === "model_pool" || protocol === "model_mix") return "model";
  return "agent";
}

/**
 * Кто действует на этом устройстве.
 * Локальное место и владелец сервера — владелец. Гость сервера — участник.
 */
export function deviceActor(input: {
  placeIsLocal: boolean;
  serverRole?: "owner" | "guest";
  /** Статус человека места. Админ места добавляет людей, даже если код гостевой. */
  peopleStatus?: MemberStatus;
  canAddOwnModel?: boolean;
}): Pick<Membership, "memberKind" | "status" | "canAddOwnModel"> {
  const owner = input.placeIsLocal || input.serverRole === "owner";
  if (owner) {
    return { memberKind: "person", status: "owner", canAddOwnModel: true };
  }
  if (input.peopleStatus === "admin") {
    return {
      memberKind: "person",
      status: "admin",
      canAddOwnModel: input.canAddOwnModel !== false,
    };
  }
  return {
    memberKind: "person",
    status: "member",
    canAddOwnModel: input.canAddOwnModel === true,
  };
}

export function actorCanAddPerson(actor: Pick<Membership, "memberKind" | "status">): boolean {
  return canAddPerson(actor);
}

function membershipOf(
  memberships: readonly Membership[],
  memberId: string,
): Membership | undefined {
  return memberships.find((item) => item.memberId === memberId);
}

/** Строки состава: сначала люди, затем модели, затем агенты. */
export function buildRoster(input: {
  localPersonName: string;
  actor: Pick<Membership, "status">;
  agents: readonly RosterAgent[];
  memberships?: readonly Membership[];
  people?: readonly RosterPerson[];
}): RosterRow[] {
  const memberships = input.memberships ?? [];
  const people = input.people ?? [];
  const rows: RosterRow[] = [];

  const localMembership = membershipOf(memberships, LOCAL_PERSON_ID);
  rows.push({
    id: LOCAL_PERSON_ID,
    kind: "person",
    name: input.localPersonName,
    status: localMembership?.status ?? input.actor.status,
    role: localMembership?.role,
  });

  for (const person of people) {
    if (person.id === LOCAL_PERSON_ID) continue;
    const stored = membershipOf(memberships, person.id);
    rows.push({
      id: person.id,
      kind: "person",
      name: person.name,
      status: stored?.status ?? person.status,
      role: stored?.role ?? person.role,
    });
  }

  const models: RosterRow[] = [];
  const agents: RosterRow[] = [];
  for (const agent of input.agents) {
    const stored = membershipOf(memberships, agent.id);
    const row: RosterRow = {
      id: agent.id,
      kind: contactKindOf(agent.protocol),
      name: agent.name,
      status: stored?.status ?? "member",
      role: stored?.role,
    };
    if (row.kind === "model") models.push(row);
    else agents.push(row);
  }
  return [...rows, ...models, ...agents];
}
