/**
 * Запрос настроек проекта живёт дольше одного монтажа чата.
 * Повторный монтаж не открывает то же окно снова.
 */

let handledProjectSettingsRequest = 0;

/** true — этот запрос ещё не открывали. */
export function takeProjectSettingsRequest(request: number): boolean {
  if (!request || request === handledProjectSettingsRequest) return false;
  handledProjectSettingsRequest = request;
  return true;
}
