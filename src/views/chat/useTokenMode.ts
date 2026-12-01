/**
 * Режим защиты: включатель, замок и панель вставки токена.
 *
 * Здесь живёт всё, что решает «можно ли снять защиту» и «что показать вместо
 * списка имён»: сам переключатель, причина замка, выезжающая таблица
 * соответствий и подсказка `⟦…` по мере набора. Зависимости приходят
 * геттерами — модуль не зависит от порядка объявлений в `ChatView`.
 */
import { computed, ref } from "vue";
import { filterTokenNames, type TokenTrigger } from "@/domain/token/trigger";
import { tokenModeLockReason } from "@/lib/tokens/agent-lock";
import type { TranslateFn } from "@/i18n/types";
import type { Session } from "@/domain/session";
import type { TokenEntry } from "@/lib/tokens/registry";

export interface TokenModeDeps {
  /** Идёт другое действие: переключатель не должен запускаться поверх него. */
  busy: () => boolean;
  setError: (text: string) => void;
  /** Открытый диалог; null — экран «Новый диалог». */
  session: () => Session | null | undefined;
  /** Диалог уже в защищённом режиме (флаг записи, намерение или замок агента). */
  isTokenSession: (session?: Session | null) => boolean;
  ensureTokens: () => Promise<void>;
  /** Связи «значение — токен» именно этого диалога: они держат защиту. */
  dialogTokenLinks: () => string[];
  /** Подключение агента требует защиту — это сильнее локальных связей. */
  agentTokenOnly: () => boolean;
  /** Все записи справочника: их число решает текст уведомления. */
  entries: () => TokenEntry[];
  /** Имена, видимые в этом диалоге: подсказка и панель вставки. */
  visibleNames: () => string[];
  setPendingTokenMode: (value: boolean) => void;
  setSessionTokenMode: (sessionId: string, on: boolean) => Promise<{ rewritten: number }>;
  /** Перечитать историю после переписывания: лента должна совпасть с базой. */
  reloadMessages: (sessionId: string) => Promise<void>;
  showNotice: (text: string) => void;
  describeError: (e: unknown) => string;
  t: TranslateFn;
}

export function useTokenMode(deps: TokenModeDeps) {
  /** Переключение уже идёт: второй клик не должен запускать его заново. */
  const tokenSwitching = ref(false);

  /** Объяснение, почему защиту этого диалога снять нельзя. */
  const tokenLockOpen = ref(false);
  /** Причина замка: подключение агента сильнее локальных связей диалога. */
  const tokenLockReason = ref<"agent" | "links" | null>(null);
  const tokenLockText = computed(() =>
    deps.t(
      tokenLockReason.value === "agent" ? "chat.tokenModeAgentLocked" : "chat.tokenModeLocked",
    ),
  );

  /** Выезжающая таблица соответствий «токен ↔ значение» — главный экран режима. */
  const tokenSheetOpen = ref(false);

  /** Панель «Вставить токен»: имена из справочника. */
  const tokenPickOpen = ref(false);
  const tokenNames = computed(() =>
    deps
      .entries()
      .map((item) => item.name)
      .sort((a, b) => a.localeCompare(b, "ru")),
  );

  /** Открытый фрагмент `⟦…` перед кареткой: подсказка по мере набора. */
  const tokenTrigger = ref<TokenTrigger | null>(null);

  /** Имена в панели подсказки: от триггера — отфильтрованные, от кнопки — все. */
  const tokenPickNames = computed(() => {
    const trigger = tokenTrigger.value;
    if (trigger) {
      return deps.isTokenSession(deps.session())
        ? filterTokenNames(deps.visibleNames(), trigger.query)
        : [];
    }
    return tokenPickOpen.value ? deps.visibleNames() : [];
  });

  const tokenPickVisible = computed(
    () => tokenPickNames.value.length > 0 && (tokenTrigger.value !== null || tokenPickOpen.value),
  );

  function toggleTokenPick(): void {
    if (deps.visibleNames().length === 0) {
      tokenPickOpen.value = false;
      tokenSheetOpen.value = true;
      return;
    }
    tokenPickOpen.value = !tokenPickOpen.value;
  }

  /**
   * Перевести диалог в защищённый режим или вернуть к обычному тексту.
   *
   * Работает и на экране «Новый диалог»: записи ещё нет — включаем намерение,
   * оно применится к сессии при первой отправке. Пустой справочник не помеха:
   * первый токен человек как раз и делает из выделения в поле ввода.
   */
  async function toggleTokenMode(): Promise<void> {
    if (deps.busy() || tokenSwitching.value) return;
    deps.setError("");
    tokenSheetOpen.value = false;
    const session = deps.session();
    const next = !deps.isTokenSession(session);
    tokenSwitching.value = true;
    try {
      // Снятие защиты смотрит только этот диалог: чужой справочник не мешает,
      // пока здесь нет ни одной связи «значение — токен».
      if (!next) {
        await deps.ensureTokens();
        // Замок подключения сильнее локальных связей: если агент требует
        // защиту, объясняем именно его, а не пары «значение — токен».
        const reason = tokenModeLockReason(deps.dialogTokenLinks(), deps.agentTokenOnly());
        if (reason) {
          tokenLockReason.value = reason;
          tokenLockOpen.value = true;
          return;
        }
      }
      const tokensReady = deps.ensureTokens();
      const noticeFor = () =>
        deps.showNotice(
          next
            ? deps.t(deps.entries().length > 0 ? "chat.tokenModeOn" : "chat.tokenModeNoEntries")
            : deps.t("chat.tokenModeOff"),
        );
      if (!session) {
        deps.setPendingTokenMode(next);
        await tokensReady;
        noticeFor();
        return;
      }
      const switching = deps.setSessionTokenMode(session.id, next);
      await tokensReady;
      const result = await switching;
      noticeFor();
      // История переписана — перечитываем, чтобы лента совпала с базой.
      if (result.rewritten > 0) await deps.reloadMessages(session.id);
    } catch (e) {
      deps.setError(deps.describeError(e));
    } finally {
      tokenSwitching.value = false;
    }
  }

  async function leaveTokenMode(): Promise<void> {
    tokenPickOpen.value = false;
    await toggleTokenMode();
  }

  return {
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
  };
}
