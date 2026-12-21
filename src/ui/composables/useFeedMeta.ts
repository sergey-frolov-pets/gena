/**
 * Подписи ленты: время сообщения, длительность ответа, блок мыслей хода,
 * подпись роли. Всё производное от `feed` и справочника агентов — состояния
 * здесь только одно: какие блоки мыслей раскрыты.
 */
import { computed, ref, type ComputedRef } from "vue";
import {
  collectTrailingThoughts,
  collectTurnThoughts,
  thoughtText,
} from "@/domain/message-steps";
import { answerElapsed, formatClock, formatDuration, type DurationUnits } from "@/shared/time";
import type { TranslateFn } from "@/i18n/types";
import type { Agent, Message, Session } from "@/storage/types";

/** Единый блок размышлений хода: ключ — id ответа (`live` — текущий ход). */
const LIVE_KEY = "live";

export interface FeedMetaDeps {
  feed: ComputedRef<Message[]>;
  durationUnits: ComputedRef<DurationUnits>;
  agents: () => Agent[];
  activeAgent: () => Agent | null | undefined;
  activeSession: () => Session | null | undefined;
  t: TranslateFn;
}

export function useFeedMeta(deps: FeedMetaDeps) {
  /** По умолчанию свёрнут; состояние живёт до перезагрузки. */
  const thoughtOpen = ref<Record<string, boolean>>({});

  function messageClock(message: Message): string {
    return formatClock(message.createdAt);
  }

  function messageElapsed(index: number): string {
    const ms = answerElapsed(deps.feed.value, index);
    return ms === null ? "" : formatDuration(ms, deps.durationUnits.value);
  }

  /** Все мысли хода, который заканчивается ответом `index`. */
  function turnThoughts(index: number): Message[] {
    return collectTurnThoughts(deps.feed.value, index);
  }

  function turnThoughtText(index: number): string {
    return thoughtText(turnThoughts(index));
  }

  function thoughtExpanded(key: string): boolean {
    return thoughtOpen.value[key] === true;
  }

  function toggleThought(key: string): void {
    const next = { ...thoughtOpen.value };
    if (next[key]) delete next[key];
    else next[key] = true;
    thoughtOpen.value = next;
  }

  /**
   * Тап по блоку размышлений целиком: на телефоне в строку «Размышления · N»
   * легко промахнуться, а раскрытый текст закрывает пол-экрана. Выделение
   * текста (перетаскиванием) тапом не считается — иначе мысль не скопировать.
   */
  function onThoughtTap(event: MouseEvent, key: string): void {
    if (!thoughtExpanded(key)) return;
    const target = event.target as HTMLElement | null;
    // Ссылки и кнопки внутри мысли живут своей жизнью.
    if (target?.closest("a, button")) return;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    // Свернули осознанно — тап не должен дойти до полотна чата и открыть ввод.
    event.stopPropagation();
    toggleThought(key);
  }

  /** Мысли текущего (ещё не завершённого) хода — тоже одним блоком. */
  const liveThoughts = computed<Message[]>(() => collectTrailingThoughts(deps.feed.value));
  const liveThoughtText = computed(() => thoughtText(liveThoughts.value));

  /** Подпись роли: имя агента, а у прямого LLM — «модель (LLM)». */
  function roleLabel(message: Message): string {
    if (message.authorName?.trim()) return message.authorName.trim();
    if (message.role !== "assistant") return deps.t(`chat.role.${message.role}` as never);
    const agent =
      deps.agents().find(
        (item) => item.id === (message.responderId || deps.activeSession()?.agentId),
      ) ?? deps.activeAgent();
    if (!agent) return deps.t("chat.agent");
    if ((agent.protocol ?? "http_json") === "openai") {
      const config = (agent.config ?? {}) as { model?: string };
      const model =
        config.model?.trim() ||
        agent.settings.llmModel?.trim() ||
        agent.name?.trim() ||
        deps.t("chat.agent");
      return `${model} (LLM)`;
    }
    return agent.name?.trim() || deps.t("chat.agent");
  }

  /** Подпись ассистента для текущего (ещё не записанного) ответа. */
  function agentRoleLabel(): string {
    return roleLabel({ role: "assistant" } as Message);
  }

  return {
    LIVE_KEY,
    thoughtOpen,
    messageClock,
    messageElapsed,
    turnThoughts,
    turnThoughtText,
    thoughtExpanded,
    toggleThought,
    onThoughtTap,
    liveThoughts,
    liveThoughtText,
    roleLabel,
    agentRoleLabel,
  };
}
