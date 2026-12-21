import { describe, expect, it } from "vitest";
import { preparePersonMessage } from "./person-message";

describe("preparePersonMessage", () => {
  it("на локальном месте отправку не готовит", () => {
    expect(preparePersonMessage("local", "привет")).toEqual({ ok: false, reason: "local" });
  });

  it("на серверном месте оставляет маску и не подставляет значение", () => {
    expect(preparePersonMessage("srv1", " счёт для ⟦клиент⟧ ")).toEqual({
      ok: true,
      text: "счёт для ⟦клиент⟧",
    });
  });
});
