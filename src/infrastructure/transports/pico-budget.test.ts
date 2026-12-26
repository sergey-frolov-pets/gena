import { beforeEach, describe, expect, it } from "vitest";
import { fetchGatewayBudgets, GatewayBudgetUnsupportedError } from "./pico-budget";
import type { PicoFrame } from "./pico-connection";

let reply: (id: string) => PicoFrame;
let last: FakeSocket;

class FakeSocket {
  readyState = 0;
  closed = false;
  listeners: Record<string, ((ev: unknown) => void)[]> = {};
  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    last = this;
    setTimeout(() => this.emit("open", {}), 0);
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== fn);
  }
  emit(type: string, ev: unknown): void {
    for (const fn of [...(this.listeners[type] ?? [])]) fn(ev);
  }
  send(data: string): void {
    const frame = JSON.parse(data) as PicoFrame;
    expect(frame.type).toBe("budget.get");
    setTimeout(() => this.emit("message", { data: JSON.stringify(reply(frame.id ?? "")) }), 0);
  }
  close(): void {
    this.closed = true;
  }
}

describe("fetchGatewayBudgets", () => {
  beforeEach(() => {
    reply = (id) => ({ type: "budget.get", id, payload: { providers: [{ provider: "deepseek", balance_usd: 2 }] } });
  });

  it("спрашивает балансы и закрывает соединение", async () => {
    const result = await fetchGatewayBudgets("wss://gw.example", "tok", FakeSocket);
    expect(result.budgets).toMatchObject([{ label: "deepseek", remaining: 2 }]);
    expect(last.protocols).toEqual(["token.tok"]);
    expect(last.closed).toBe(true);
  });

  it("старый шлюз узнаётся по unknown_type", async () => {
    reply = () => ({ type: "error", payload: { code: "unknown_type", message: "unknown message type: budget.get" } });
    await expect(fetchGatewayBudgets("wss://gw.example", "tok", FakeSocket)).rejects.toBeInstanceOf(
      GatewayBudgetUnsupportedError,
    );
    expect(last.closed).toBe(true);
  });
});
