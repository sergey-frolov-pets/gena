/**
 * Участники места и комнаты: человек, модель, агент.
 *
 * Людей добавляет только человек со статусом владельца или админа.
 * Модель и агент людей не добавляют.
 */

export type MemberKind = "person" | "model" | "agent";

export type MemberStatus = "owner" | "admin" | "member";

export type MembershipScope = "place" | "project" | "channel" | "chat";

export interface Member {
  id: string;
  kind: MemberKind;
  name: string;
  placeId: string;
}

export interface Membership {
  id: string;
  scope: MembershipScope;
  scopeId: string;
  memberId: string;
  memberKind: MemberKind;
  status: MemberStatus;
  /** Роль ограничивает действия, например работу с кодом. */
  role?: string;
  /** Участник может добавить свою модель или агента в общий перечень. */
  canAddOwnModel: boolean;
  /** Имя человека, если его ещё нет в отдельном справочнике. */
  name?: string;
}

/** Роль, с которой агент может продолжить ход сам, пока не упрётся в потолок. */
export const ROLE_AUTONOMOUS = "autonomous";
/** Роль работы с кодом. */
export const ROLE_CODE = "code";

const SCOPE_SEPARATOR = ":";

/** Ключ состава: вид области и её id. */
export function membershipScopeKey(scope: MembershipScope, scopeId: string): string {
  return `${scope}${SCOPE_SEPARATOR}${scopeId}`;
}

/** Человека в эту область добавляет только владелец или админ-человек. */
export function canAddPerson(
  actor: Pick<Membership, "memberKind" | "status"> | null | undefined,
): boolean {
  if (!actor || actor.memberKind !== "person") return false;
  return actor.status === "owner" || actor.status === "admin";
}

/** Свою модель или агента добавляет владелец, админ или участник с правом. */
export function canAddOwnModel(
  actor: Pick<Membership, "status" | "canAddOwnModel"> | null | undefined,
): boolean {
  if (!actor) return false;
  if (actor.status === "owner" || actor.status === "admin") return true;
  return actor.canAddOwnModel === true;
}
