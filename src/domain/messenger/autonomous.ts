/**
 * Автономный ход агента в канале.
 *
 * Роль `autonomous` продолжает работу сама. Следующий ход не начинается,
 * если канал уже упёрся в перечень или потолок, человек остановил ход,
 * или выбран предел самостоятельных шагов.
 */

import { ROLE_AUTONOMOUS } from "./member";
import type { ChannelBlock } from "./channel-gate";

/** Больше самостоятельных шагов подряд один ответ не запускает. */
export const AUTONOMOUS_TURN_LIMIT = 8;

export function isAutonomousRole(role: string | undefined): boolean {
  return role === ROLE_AUTONOMOUS;
}

export function shouldContinueAutonomous(input: {
  role: string | undefined;
  block: ChannelBlock;
  turnsDone: number;
  stopped: boolean;
}): boolean {
  if (!isAutonomousRole(input.role)) return false;
  if (input.stopped) return false;
  if (input.block) return false;
  if (input.turnsDone >= AUTONOMOUS_TURN_LIMIT) return false;
  return true;
}
