import { computed, nextTick, ref, type Ref } from "vue";
import { placeBubble } from "@/domain/token/caret-point";
import { formatToken } from "@/domain/token/format";
import { valueForUntokenize } from "@/domain/privacy/panel-name";
import { tokenIndexAt } from "@/lib/tokens/forms";
import type { Message } from "@/storage/types";

export interface ChatPickDeps {
  messages: Ref<Message[]>;
  /** Формы, которыми значение показано в сообщении: `имя#номер` → текст. */
  messageForms: Ref<Record<string, Record<string, string>>>;
  keyboardBottom: () => number;
  spellings: (name: string) => string[];
  tokenEntryByName: (name: string) => { value?: string } | undefined;
  editMessage: (id: string, content: string) => unknown;
}

export interface ChatPick {
  messageId: string;
  name: string;
  start: number;
  end: number;
  /** Красная подсветка: токен уже стоит. Жёлтая — только предложение заменить. */
  tokenized: boolean;
}

/**
 * Облачко в ленте: те же написания и крестик, что у поля ввода.
 * Место считается по подсветке: прокрутка и клавиатура его не отрывают.
 */
export function useChatPick(deps: ChatPickDeps) {
  const pick = ref<ChatPick | null>(null);
  const spellings = computed(() => deps.spellings(pick.value?.name ?? ""));

  /** Куда встало облачко ленты: считаем по месту подсветки, не по точке тапа. */
  const anchor = ref<{ left: number; top: number; below: boolean } | null>(null);
  const box = ref<HTMLElement | null>(null);
  /** Подсветка, за которой держится облачко: переживает перерисовку ленты. */
  let mark: HTMLElement | null = null;
  let frame = 0;

  /** Подсветка, у которой открыто облачко: после перерисовки ищем её заново. */
  function markElement(target: { messageId: string; start: number; end: number }): HTMLElement | null {
    if (mark?.isConnected) return mark;
    mark = null;
    const host = document.querySelector(`[data-message-id="${target.messageId}"]`);
    if (!(host instanceof HTMLElement)) return null;
    for (const node of host.querySelectorAll<HTMLElement>(".md-token, .md-offer")) {
      if (Number(node.dataset.start) === target.start && Number(node.dataset.end) === target.end) {
        return node;
      }
    }
    return null;
  }

  /**
   * Облачко ленты держится за подсветку: прокрутка, клавиатура и поворот экрана
   * его не отрывают. Подсветки нет (сообщение переписали) — облачко гасим,
   * иначе оно висело бы над чужим текстом.
   */
  async function place(): Promise<void> {
    const current = pick.value;
    if (!current) {
      mark = null;
      anchor.value = null;
      return;
    }
    await nextTick();
    if (!pick.value) return;
    const word = markElement(current);
    if (!word) {
      mark = null;
      anchor.value = null;
      pick.value = null;
      return;
    }
    const bubble = box.value;
    if (!bubble) return;
    const rect = word.getBoundingClientRect();
    const placement = placeBubble({
      wordLeft: rect.left + rect.width / 2,
      wordTop: rect.top,
      lineHeight: rect.height,
      bubbleWidth: bubble.offsetWidth,
      bubbleHeight: bubble.offsetHeight,
      boxWidth: window.innerWidth,
      inset: 8,
    });
    // Клавиатура: облачко не должно уйти под неё.
    const limit = Math.max(8, deps.keyboardBottom() - bubble.offsetHeight - 8);
    anchor.value = {
      left: placement.left,
      top: Math.min(placement.top, limit),
      below: placement.below,
    };
  }

  /** Не чаще раза в кадр: прокрутка ленты приходит десятками событий. */
  function schedule(): void {
    if (!pick.value || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      void place();
    });
  }

  // Кадр и ссылка на подсветку не должны переживать компонент: иначе после
  // размонтирования rAF дёргает уже несуществующий чат.
  function dispose(): void {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    mark = null;
  }

  function open(node: HTMLElement, messageId: string): boolean {
    const name = node.dataset.name ?? "";
    const start = Number(node.dataset.start);
    const end = Number(node.dataset.end);
    if (!name || !Number.isFinite(start) || !Number.isFinite(end)) return false;
    mark = node;
    pick.value = {
      messageId,
      name,
      start,
      end,
      tokenized: node.classList.contains("md-token"),
    };
    void place();
    return true;
  }

  /** Спрятать облачко, не меняя текст (Esc, клик мимо, смена выделения). */
  function clear(): void {
    mark = null;
    anchor.value = null;
    pick.value = null;
  }

  function formKey(name: string, index: number): string {
    return `${name.toLocaleLowerCase()}#${index}`;
  }

  function rememberForm(messageId: string, key: string, text: string): void {
    const bag = { ...(deps.messageForms.value[messageId] ?? {}), [key]: text };
    deps.messageForms.value = { ...deps.messageForms.value, [messageId]: bag };
  }

  /** Жёлтая подсветка в ленте: поставить токен вместо значения. */
  function applyToken(): void {
    const current = pick.value;
    if (!current || current.tokenized) return;
    const message = deps.messages.value.find((item) => item.id === current.messageId);
    if (!message) {
      pick.value = null;
      return;
    }
    const slice = message.content.slice(current.start, current.end);
    const next =
      message.content.slice(0, current.start) +
      formatToken(current.name) +
      message.content.slice(current.end);
    const index = tokenIndexAt(next, current.name, current.start);
    rememberForm(current.messageId, formKey(current.name, index), slice);
    void deps.editMessage(current.messageId, next);
    pick.value = null;
  }

  /** Другое написание в этом месте сообщения. Токен остаётся, меняется видимый текст. */
  function applySpelling(spelling: string): void {
    const current = pick.value;
    const text = spelling.trim();
    if (!current || !text) return;
    const message = deps.messages.value.find((item) => item.id === current.messageId);
    if (!message) {
      pick.value = null;
      return;
    }
    const slice = message.content.slice(current.start, current.end);
    if (slice.startsWith("⟦")) {
      const index = tokenIndexAt(message.content, current.name, current.start);
      rememberForm(current.messageId, formKey(current.name, index), text);
    } else {
      const next = message.content.slice(0, current.start) + text + message.content.slice(current.end);
      void deps.editMessage(current.messageId, next);
    }
    pick.value = null;
  }

  /** Крестик в ленте: снять токен в этом месте или просто закрыть облачко. */
  function dismiss(): void {
    const current = pick.value;
    if (!current) return;
    const message = deps.messages.value.find((item) => item.id === current.messageId);
    const slice = message?.content.slice(current.start, current.end) ?? "";
    if (message && slice.startsWith("⟦")) {
      const index = tokenIndexAt(message.content, current.name, current.start);
      const form = deps.messageForms.value[current.messageId]?.[formKey(current.name, index)];
      // Значение, не скобки: иначе «отмена» оставляла ⟦имя⟧ в тексте.
      const value = valueForUntokenize({
        form,
        entryValue: deps.tokenEntryByName(current.name)?.value,
        name: current.name,
      });
      const next = message.content.slice(0, current.start) + value + message.content.slice(current.end);
      void deps.editMessage(current.messageId, next);
    }
    pick.value = null;
  }

  return {
    chatPick: pick,
    chatPickAnchor: anchor,
    chatPickBox: box,
    chatSpellings: spellings,
    placeChatPick: place,
    scheduleChatPickPlace: schedule,
    openChatMark: open,
    applyChatToken: applyToken,
    applyChatSpelling: applySpelling,
    dismissChatPick: dismiss,
    clearChatPick: clear,
    disposeChatPick: dispose,
  };
}
