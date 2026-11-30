/**
 * Решение «что делать с ошибкой хода»: повтор, стоп, обрыв связи или ошибка.
 * Проверяем чистую функцию, без транспорта и без интерфейса.
 */
import { describe, expect, it } from "vitest";
import { classifyFailure } from "./failure";

const ctx = (patch: Partial<Parameters<typeof classifyFailure>[1]> = {}) => ({
  aborted: false,
  stoppedByUser: false,
  allowResend: true,
  ...patch,
});

const code = (value: string) => Object.assign(new Error(value), { code: value });

describe("classifyFailure", () => {
  it("ход потерян и повтор разрешён — отправляем заново", () => {
    expect(classifyFailure(code("turn_lost"), ctx())).toEqual({
      keepPending: true,
      action: "resend",
    });
  });

  it("ход потерян, но повтор уже был — не повторяем, ждём связи", () => {
    // Второй `turn_lost` не повторяем: иначе при мёртвом агенте получится петля.
    expect(classifyFailure(code("turn_lost"), ctx({ allowResend: false }))).toEqual({
      keepPending: true,
      action: "link_lost",
    });
  });

  it("нажали «Стоп» — статус, не ошибка", () => {
    expect(classifyFailure(new Error("aborted"), ctx({ aborted: true, stoppedByUser: true }))).toEqual({
      keepPending: false,
      action: "stopped",
    });
  });

  it("обрыв сети — статус и ход помним", () => {
    for (const value of ["network", "ws_closed", "ws_connect"]) {
      expect(classifyFailure(code(value), ctx())).toEqual({
        keepPending: true,
        action: "link_lost",
      });
    }
  });

  it("таймаут сокета — молча, но ход помним", () => {
    expect(classifyFailure(code("ws_timeout"), ctx())).toEqual({
      keepPending: true,
      action: "error",
    });
  });

  it("смысловая ошибка — показываем и ход не помним", () => {
    expect(classifyFailure(Object.assign(new Error("нет ключа"), { code: "no_key" }), ctx())).toEqual({
      keepPending: false,
      action: "error",
    });
  });

  it("ошибка без кода — тоже не запоминаем", () => {
    expect(classifyFailure(new Error("что-то"), ctx()).keepPending).toBe(false);
  });

  it("оборванный запрос не считается сетевым", () => {
    expect(classifyFailure(code("network"), ctx({ aborted: true }))).toEqual({
      keepPending: false,
      action: "error",
    });
  });
});
