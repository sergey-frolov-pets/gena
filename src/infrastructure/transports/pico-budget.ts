/**
 * Балансы провайдеров за шлюзом GenaClaw: отдельное короткое соединение,
 * один кадр `budget.get` и один ответ. Ход и диалоги не затрагиваются.
 */

import { gatewayBudgets, type GatewayBudgets } from "@/domain/provider-budget";
import { AgentClientError } from "./client-error";
import { PicoConnection, type PicoSocketCtor } from "./pico-connection";
import { budgetFrame, buildWsUrl } from "./pico-frames";

const TIMEOUT_MS = 10_000;

/** Шлюз старый и кадра `budget.get` не знает. */
export class GatewayBudgetUnsupportedError extends Error {
  constructor() {
    super("gateway does not support budget.get");
    this.name = "GatewayBudgetUnsupportedError";
  }
}

export async function fetchGatewayBudgets(
  address: string,
  token: string,
  ctor: PicoSocketCtor | undefined = (globalThis as { WebSocket?: PicoSocketCtor }).WebSocket,
): Promise<GatewayBudgets> {
  if (!ctor) throw new AgentClientError("WebSocket is not available", undefined, "ws_connect");
  const conn = new PicoConnection(ctor);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = new Promise<GatewayBudgets>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new AgentClientError("budget timed out", undefined, "ws_timeout")),
        TIMEOUT_MS,
      );
      conn.setHandlers({
        onMessage: (frame) => {
          if (frame.type === "budget.get") resolve(gatewayBudgets(frame.payload));
          else if (frame.type === "error") {
            reject(
              frame.payload?.code === "unknown_type"
                ? new GatewayBudgetUnsupportedError()
                : new AgentClientError("gateway error", undefined, "pico_error", frame.payload?.message),
            );
          }
        },
        onClose: () => reject(new AgentClientError("closed", undefined, "ws_closed")),
      });
    });
    const opened = conn.connect(buildWsUrl(address, "__gena_budget__"), token).then(
      () => conn.send(budgetFrame()),
      () => {
        throw new AgentClientError("connect failed", undefined, "ws_connect");
      },
    );
    await Promise.race([opened, answer]);
    return await answer;
  } finally {
    clearTimeout(timer);
    conn.close();
  }
}
