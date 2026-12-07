import { computed, ref, type Ref } from "vue";
import { loadTokens, tokenEntries, tokensLoaded, type TokenEntry } from "@/lib/tokens/registry";
import { filterTokenNames, type TokenTrigger } from "@/domain/token/trigger";
import { tokenModeLockReason, type TokenModeLock } from "@/lib/tokens/agent-lock";
import { describeError } from "@/lib/app/errors";
import type { TranslateFn } from "@/i18n/types";
import type { Session } from "@/storage/types";

/** Что панели токенов нужно знать о внешнем мире ChatView. */
export interface TokensPanelDeps {
  t: TranslateFn;
  /** Диалог занят ходом: переключение режима в это время не начинаем. */
  busy: () => boolean;
  /** Общая строка ошибки чата. */
  error: Ref<string>;
  /** Открытый диалог (у «Нового диалога» записи ещё нет). */
  activeSession: () => Session | undefined;
  activeSessionId: () => string | null | undefined;
  /** Диалог в защищённом режиме — с учётом требования подключения. */
  isTokenSession: (session?: Session | null) => boolean;
  /** Подключение агента требует защищённый режим. */
  agentTokenOnly: () => boolean;
  /** Намерение «новый диалог в защищённом режиме». */
  pendingTokenMode: Ref<boolean>;
  showNotice: (text: string) => void;
  /** Связи «значение — токен» в этом диалоге: мешают снять защиту. */
  dialogTokenLinks: () => string[];
  setSessionTokenMode: (id: string, on: boolean) => Promise<{ rewritten: number }>;
  /** Полный справочник открывается отдельной вкладкой — событие наружу. */
  emitOpenTokens: () => void;
  loadMessages: (id: string) => Promise<void>;
}

/** Токеновый режим: переключатель, выезжающая таблица, панель вставки, справочник. */
export function useTokensPanel(deps: TokensPanelDeps) {
  const { t, error, activeSession, activeSessionId, isTokenSession, agentTokenOnly } = deps;

  /** Справочник нужен движку подстановки: читаем его до первого решения. */
  async function ensureTokens(): Promise<void> {
    if (tokensLoaded.value) return;
    await loadTokens().catch(() => undefined);
  }

  /** Переключение уже идёт: второй клик не должен запускать его заново. */
  const tokenSwitching = ref(false);

  /** Объяснение, почему защиту этого диалога снять нельзя. */
  const tokenLockOpen = ref(false);
  /** Причина замка: подключение агента сильнее локальных связей диалога. */
  const tokenLockReason = ref<TokenModeLock>(null);
  const tokenLockText = computed(() =>
    t(tokenLockReason.value === "agent" ? "chat.tokenModeAgentLocked" : "chat.tokenModeLocked"),
  );

  /**
   * Перевести диалог в защищённый режим или вернуть к обычному тексту.
   *
   * Работает и на экране «Новый диалог»: записи ещё нет — включаем намерение,
   * оно применится к сессии при первой отправке. Пустой справочник не помеха:
   * первый токен человек как раз и делает из выделения в поле ввода.
   */
  async function toggleTokenMode(): Promise<void> {
    if (deps.busy() || tokenSwitching.value) return;
    error.value = "";
    tokenSheetOpen.value = false;
    const session = activeSession();
    const next = !isTokenSession(session);
    tokenSwitching.value = true;
    try {
      // Снятие защиты смотрит только этот диалог: чужой справочник не мешает,
      // пока здесь нет ни одной связи «значение — токен».
      if (!next) {
        await ensureTokens();
        // Замок подключения сильнее локальных связей: если агент требует
        // защиту, объясняем именно его, а не пары «значение — токен».
        const reason = tokenModeLockReason(deps.dialogTokenLinks(), agentTokenOnly());
        if (reason) {
          tokenLockReason.value = reason;
          tokenLockOpen.value = true;
          return;
        }
      }
      const tokensReady = ensureTokens();
      const noticeFor = () =>
        deps.showNotice(
          next
            ? t(tokenEntries.value.length > 0 ? "chat.tokenModeOn" : "chat.tokenModeNoEntries")
            : t("chat.tokenModeOff"),
        );
      if (!session) {
        deps.pendingTokenMode.value = next;
        await tokensReady;
        noticeFor();
        return;
      }
      const switching = deps.setSessionTokenMode(session.id, next);
      await tokensReady;
      const result = await switching;
      noticeFor();
      // История переписана — перечитываем, чтобы лента совпала с базой.
      if (result.rewritten > 0) await deps.loadMessages(session.id);
    } catch (e) {
      error.value = describeError(e, t);
    } finally {
      tokenSwitching.value = false;
    }
  }

  /** Выезжающая таблица соответствий «токен ↔ значение» — главный экран режима. */
  const tokenSheetOpen = ref(false);

  /** Панель «Вставить токен»: имена из справочника. */
  const tokenPickOpen = ref(false);
  const tokenNames = computed(() =>
    tokenEntries.value.map((item) => item.name).sort((a, b) => a.localeCompare(b, "ru")),
  );

  /** Открытый фрагмент `⟦…` перед кареткой: подсказка по мере набора. */
  const tokenTrigger = ref<TokenTrigger | null>(null);

  /** Имена в панели подсказки: от триггера — отфильтрованные, от кнопки — все. */
  const tokenPickNames = computed(() => {
    const trigger = tokenTrigger.value;
    if (trigger) {
      return isTokenSession(activeSession()) ? filterTokenNames(tokenNames.value, trigger.query) : [];
    }
    return tokenPickOpen.value ? tokenNames.value : [];
  });

  const tokenPickVisible = computed(
    () => tokenPickNames.value.length > 0 && (tokenTrigger.value !== null || tokenPickOpen.value),
  );

  function toggleTokenPick(): void {
    if (tokenEntries.value.length === 0) {
      tokenPickOpen.value = false;
      tokenSheetOpen.value = true;
      return;
    }
    tokenPickOpen.value = !tokenPickOpen.value;
  }

  async function leaveTokenMode(): Promise<void> {
    tokenPickOpen.value = false;
    await toggleTokenMode();
  }

  /** Открыть выезжающую таблицу соответствий прямо в чате. */
  function openDictionary(): void {
    tokenPickOpen.value = false;
    tokenSheetOpen.value = true;
  }

  /** Полный справочник — перенос файлом и морфологический словарь (дополнение). */
  function openTokensTab(): void {
    deps.emitOpenTokens();
  }

  /**
   * Токены, созданные на ещё не сохранённом диалоге. После первой отправки
   * привязываются к новой сессии и больше не светятся в чужих.
   */
  const pendingSessionTokenIds = ref<string[]>([]);

  /** Токен с пустого диалога держим, пока диалог не сохранится. */
  function noteSessionToken(entry: TokenEntry): void {
    if (entry.shared || entry.sessionId || activeSessionId()) return;
    if (pendingSessionTokenIds.value.includes(entry.id)) return;
    pendingSessionTokenIds.value = [...pendingSessionTokenIds.value, entry.id];
  }

  return {
    ensureTokens,
    tokenSwitching,
    tokenLockOpen,
    tokenLockReason,
    tokenLockText,
    toggleTokenMode,
    tokenSheetOpen,
    tokenPickOpen,
    tokenNames,
    tokenTrigger,
    tokenPickNames,
    tokenPickVisible,
    toggleTokenPick,
    leaveTokenMode,
    openDictionary,
    openTokensTab,
    pendingSessionTokenIds,
    noteSessionToken,
  };
}
