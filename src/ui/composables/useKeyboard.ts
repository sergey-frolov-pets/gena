/**
 * Клавиатура в чате: Enter/Ctrl+Enter в поле ввода и глобальный Escape,
 * который закрывает всё, что открыто поверх ленты.
 */
import { onBeforeUnmount, onMounted } from "vue";
import { isSendKey } from "@/domain/composer";

export interface ComposerKeyOptions {
  /** Escape в поле (закрыть подсказку токена). `true` — событие обработано. */
  onEscape?: () => boolean;
  /** Enter без отправки: выделение сдвинулось, плашку надо пересчитать. */
  onLineBreak?: () => void;
  /** Enter или Ctrl/Cmd+Enter — отправить реплику. */
  onSend: () => void;
}

export function useComposerKeys(options: ComposerKeyOptions): {
  onComposerKey: (event: KeyboardEvent) => void;
} {
  function onComposerKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && options.onEscape?.()) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" && !isSendKey(event)) options.onLineBreak?.();
    if (!isSendKey(event)) return;
    event.preventDefault();
    options.onSend();
  }

  return { onComposerKey };
}

/**
 * Единый Escape на всё окно. Обработчик получает событие, чтобы успеть
 * отменить действие браузера только там, где это нужно.
 */
export function useEscapeKey(
  handler: (event: KeyboardEvent) => void,
  isActive: () => boolean = () => true,
): { onGlobalKey: (event: KeyboardEvent) => void } {
  function onGlobalKey(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !isActive()) return;
    handler(event);
  }

  onMounted(() => window.addEventListener("keydown", onGlobalKey));
  onBeforeUnmount(() => window.removeEventListener("keydown", onGlobalKey));

  return { onGlobalKey };
}
