/**
 * Режим защиты: когда переключатель срабатывает, когда упирается в замок
 * и что происходит на экране «Новый диалог», где записи ещё нет.
 */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useTokenMode } from "./useTokenMode";

function setup(options: {
  sessionId?: string | null;
  tokenOn?: boolean;
  agentOnly?: boolean;
  links?: string[];
  entries?: number;
  names?: string[];
  rewritten?: number;
} = {}) {
  const sessionId = ref<string | null>(options.sessionId ?? null);
  const tokenOn = ref(options.tokenOn ?? false);
  const agentOnly = ref(options.agentOnly ?? false);
  const error = ref("");
  const pendingMode = ref(false);
  const notices: string[] = [];

  const setSessionTokenMode = vi.fn(async (_id: string, on: boolean) => {
    tokenOn.value = on;
    return { rewritten: options.rewritten ?? 0 };
  });
  const reloadMessages = vi.fn(async () => undefined);

  const api = useTokenMode({
    busy: () => false,
    setError: (text) => {
      error.value = text;
    },
    session: () => (sessionId.value ? ({ id: sessionId.value } as never) : null),
    isTokenSession: () => agentOnly.value || tokenOn.value || pendingMode.value,
    ensureTokens: async () => undefined,
    dialogTokenLinks: () => options.links ?? [],
    agentTokenOnly: () => agentOnly.value,
    entries: () => Array.from({ length: options.entries ?? 0 }, (_, i) => ({ name: `имя${i}` })) as never,
    visibleNames: () => options.names ?? ["жена", "город"],
    setPendingTokenMode: (value) => {
      pendingMode.value = value;
    },
    setSessionTokenMode,
    reloadMessages,
    showNotice: (text) => notices.push(text),
    describeError: () => "ошибка",
    t: (key) => key,
  });

  return { sessionId, tokenOn, agentOnly, error, pendingMode, notices, setSessionTokenMode, reloadMessages, ...api };
}

describe("useTokenMode", () => {
  it("на пустом диалоге включает намерение, а не сессию", async () => {
    const h = setup({ entries: 2 });
    await h.toggleTokenMode();
    expect(h.pendingMode.value).toBe(true);
    expect(h.setSessionTokenMode).not.toHaveBeenCalled();
    expect(h.notices).toEqual(["chat.tokenModeOn"]);
    expect(h.tokenSwitching.value).toBe(false);
  });

  it("пустой справочник не мешает включить защиту", async () => {
    const h = setup({ entries: 0 });
    await h.toggleTokenMode();
    expect(h.notices).toEqual(["chat.tokenModeNoEntries"]);
  });

  it("снимает защиту у диалога без связей", async () => {
    const h = setup({ sessionId: "s1", tokenOn: true });
    await h.toggleTokenMode();
    expect(h.setSessionTokenMode).toHaveBeenCalledWith("s1", false);
    expect(h.tokenLockOpen.value).toBe(false);
  });

  it("связи «значение — токен» держат защиту и объясняют почему", async () => {
    const h = setup({ sessionId: "s1", tokenOn: true, links: ["жена"] });
    await h.toggleTokenMode();
    expect(h.setSessionTokenMode).not.toHaveBeenCalled();
    expect(h.tokenLockOpen.value).toBe(true);
    expect(h.tokenLockReason.value).toBe("links");
    expect(h.tokenLockText.value).toBe("chat.tokenModeLocked");
  });

  it("замок агента важнее локальных связей", async () => {
    const h = setup({ sessionId: "s1", links: ["жена"], agentOnly: true });
    await h.toggleTokenMode();
    expect(h.tokenLockReason.value).toBe("agent");
    expect(h.tokenLockText.value).toBe("chat.tokenModeAgentLocked");
  });

  it("переписанную историю перечитывает, нетронутую — нет", async () => {
    const h = setup({ sessionId: "s1", rewritten: 3 });
    await h.toggleTokenMode();
    expect(h.reloadMessages).toHaveBeenCalledWith("s1");

    const quiet = setup({ sessionId: "s2", rewritten: 0 });
    await quiet.toggleTokenMode();
    expect(quiet.reloadMessages).not.toHaveBeenCalled();
  });

  it("подсказка `⟦…` показывает только имена этого диалога", () => {
    const h = setup({ sessionId: "s1", tokenOn: true });
    h.tokenTrigger.value = { query: "гор", start: 0, end: 3 } as never;
    expect(h.tokenPickNames.value).toEqual(["город"]);
    expect(h.tokenPickVisible.value).toBe(true);

    // Вне защищённого режима триггер не подсказывает: значения не утекают.
    h.tokenOn.value = false;
    h.pendingMode.value = false;
    expect(h.tokenPickNames.value).toEqual([]);
    expect(h.tokenPickVisible.value).toBe(false);
  });

  it("панель без имён открывает таблицу соответствий", () => {
    const h = setup({ names: [] });
    h.toggleTokenPick();
    expect(h.tokenSheetOpen.value).toBe(true);
    expect(h.tokenPickOpen.value).toBe(false);
  });
});
