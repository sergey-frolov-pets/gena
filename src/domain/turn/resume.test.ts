import { describe, expect, it } from "vitest";
import type { Message } from "@/storage/types";
import {
  hasAnswerSince,
  isPendingFresh,
  PENDING_TTL_MS,
  planResume,
  shouldResume,
  type PendingTurn,
} from "./resume";

const NOW = 1_000_000_000;
const turn = (text = "вопрос", at = NOW - 60_000): PendingTurn => ({
  sessionId: "s1",
  text,
  at,
});

function msg(
  id: string,
  role: Message["role"],
  content = id,
  kind?: Message["kind"],
  createdAt = 0,
): Message {
  return { id, sessionId: "s1", role, content, createdAt, kind };
}

describe("незавершённый ход", () => {
  it("свежий ход — моложе TTL", () => {
    expect(isPendingFresh(turn("вопрос", NOW - 1_000), NOW)).toBe(true);
    expect(isPendingFresh(turn("вопрос", NOW - PENDING_TTL_MS + 1), NOW)).toBe(true);
  });

  it("старый ход и ход из будущего не догоняем", () => {
    expect(isPendingFresh(turn("вопрос", NOW - PENDING_TTL_MS), NOW)).toBe(false);
    expect(isPendingFresh(turn("вопрос", NOW + 5_000), NOW)).toBe(false);
    expect(isPendingFresh(turn("вопрос", 0), NOW)).toBe(false);
  });

  it("догоняем, если после реплики нет ответа", () => {
    const list = [
      msg("u1", "user", "раньше"),
      msg("a1", "assistant"),
      msg("u2", "user", "вопрос"),
      msg("t2", "assistant", "мысль", "thought"),
    ];
    expect(shouldResume(list, turn("вопрос"), NOW)).toBe(true);
  });

  it("не догоняем, если ответ уже есть", () => {
    const list = [
      msg("u1", "user", "вопрос"),
      msg("a1", "assistant", "ответ"),
    ];
    expect(shouldResume(list, turn("вопрос"), NOW)).toBe(false);
  });

  it("пустой текст и отсутствие реплики — не догоняем", () => {
    expect(shouldResume([msg("u1", "user", "другое"), msg("a1", "assistant")], turn("вопрос"), NOW)).toBe(
      false,
    );
    expect(shouldResume([msg("u1", "user", "вопрос")], turn("   "), NOW)).toBe(false);
  });

  it("старый ход не догоняется даже без ответа", () => {
    expect(shouldResume([msg("u1", "user", "вопрос")], turn("вопрос", NOW - PENDING_TTL_MS), NOW)).toBe(
      false,
    );
  });
});

describe("ответ после отправки", () => {
  const at = NOW - 60_000;
  const answered = (createdAt: number, role: Message["role"] = "assistant", kind?: Message["kind"]): Message => ({
    id: "m",
    sessionId: "s1",
    role,
    content: "текст",
    createdAt,
    kind,
  });

  it("ответ, легший после отправки, считается ответом", () => {
    expect(hasAnswerSince([answered(at + 1_000)], at)).toBe(true);
  });

  it("ответ до отправки (часы телефона разошлись на секунду) тоже считается", () => {
    expect(hasAnswerSince([answered(at - 1_000)], at)).toBe(true);
  });

  it("реплика пользователя и мысли ответом не считаются", () => {
    expect(hasAnswerSince([answered(at + 1_000, "user")], at)).toBe(false);
    expect(hasAnswerSince([answered(at + 1_000, "assistant", "thought")], at)).toBe(false);
  });

  it("старый ответ до реплики не закрывает догон", () => {
    expect(hasAnswerSince([answered(at - 60_000)], at)).toBe(false);
    expect(hasAnswerSince([], at)).toBe(false);
  });
});

describe("planResume", () => {
  it("хода нет — ничего не делаем", () => {
    expect(planResume([], null, NOW)).toBe("skip");
  });

  it("ход протух — не догоняем", () => {
    expect(planResume([msg("m1", "user", "вопрос")], turn("вопрос", NOW - PENDING_TTL_MS - 1), NOW)).toBe("skip");
  });

  it("ответ уже в истории — забыть", () => {
    const list = [
      msg("m1", "user", "вопрос"),
      msg("m2", "assistant", "ответ", undefined, NOW - 30_000),
    ];
    expect(planResume(list, turn("вопрос", NOW - 60_000), NOW)).toBe("answered");
  });

  it("реплика есть, ответа нет — слушать и повторить", () => {
    const list = [msg("m1", "user", "вопрос")];
    expect(planResume(list, turn("вопрос", NOW - 60_000), NOW)).toBe("listen_and_resend");
  });

  it("реплики в истории нет — только слушать, без повтора", () => {
    const list = [msg("m1", "user", "другое")];
    expect(planResume(list, turn("вопрос", NOW - 60_000), NOW)).toBe("listen");
  });
});
