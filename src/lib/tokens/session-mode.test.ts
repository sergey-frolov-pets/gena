/**
 * Защищённый режим диалога: включение переписывает историю значениями → токенами,
 * выключение возвращает значения обратно.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/storage/db";
import { clearTokenRecords } from "@/storage/tokens";
import { resetDeviceStore } from "@/test/device-store";
import { resetAgentKeyCipherCache } from "@/crypto/agent-key-cipher";
import { resetTokenCipherCache } from "@/crypto/token-cipher";
import {
  appendMessage,
  createSession,
  loadSessions,
  setSessionTokenMode,
  sessions,
} from "@/lib/app/store";
import { loadTokens } from "@/lib/tokens/registry";

describe("store: защищённый режим", () => {
  beforeEach(async () => {
    await closeDb();
    await clearTokenRecords();
    resetDeviceStore();
    resetAgentKeyCipherCache();
    resetTokenCipherCache();
    await loadTokens();
    await loadSessions();
  });

  it("включение при создании прячет значения, снять защиту нельзя", async () => {
    const session = await createSession("agent-1", "Диалог");

    const on = await setSessionTokenMode(session.id, true);
    expect(on.rewritten).toBe(0);
    expect(sessions.value.find((s) => s.id === session.id)?.tokenMode).toBe(true);

    const off = await setSessionTokenMode(session.id, false);
    expect(off.rewritten).toBe(0);
    expect(sessions.value.find((s) => s.id === session.id)?.tokenMode).toBe(true);
  });

  it("обычный диалог с сообщениями защиту уже не включает", async () => {
    const session = await createSession("agent-1", "Обычный");
    await appendMessage(session.id, "user", "обычный текст");
    const result = await setSessionTokenMode(session.id, true);
    expect(result.rewritten).toBe(0);
    expect(sessions.value.find((s) => s.id === session.id)?.tokenMode).toBeUndefined();
  });

  it("флаг режима виден сразу, не после переписывания истории", async () => {
    const session = await createSession("agent-1", "Сразу");

    const pending = setSessionTokenMode(session.id, true);
    expect(sessions.value.find((s) => s.id === session.id)?.tokenMode).toBe(true);
    await pending;
    expect(sessions.value.find((s) => s.id === session.id)?.tokenMode).toBe(true);
  });

  it("без изменений в тексте записи не переписываются", async () => {
    const session = await createSession("agent-1", "Пустой");
    const result = await setSessionTokenMode(session.id, true);
    expect(result.rewritten).toBe(0);
    await appendMessage(session.id, "user", "обычный текст без значений");
  });
});
