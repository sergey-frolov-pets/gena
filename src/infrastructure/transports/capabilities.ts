/**
 * Возможности протоколов — значения берутся из доменной таблицы.
 *
 * Оставлено ради совместимости импортов; новой код должен спрашивать
 * `capabilitiesOfProtocol` или `capabilitiesOf(agent)`.
 */

import { CAPABILITIES } from "@/domain/protocol";

export const HTTP_CAPABILITIES = CAPABILITIES.http_json;
export const OPENAI_CAPABILITIES = CAPABILITIES.openai;
export const PICO_CAPABILITIES = CAPABILITIES.pico_ws;
