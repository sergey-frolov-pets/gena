import { inject, provide, type InjectionKey } from "vue";

/**
 * Общее состояние `ChatView` для подкомпонентов (композер, панели, листы).
 *
 * Провайдер один — сама `ChatView`: она владеет ref-ами и действиями.
 * Потребитель (`<ChatComposer>` и др.) объявляет свой интерфейс и делает
 * `const state = useChatState<ChatComposerState>()`. Так ChatView не обязана
 * знать, кому и что нужно, а подкомпонент не тащит 30 пропсов.
 *
 * Тип-контракт объявлен на стороне потребителя: compile-time проверка
 * остаётся в компоненте, runtime-страховка — здесь (понятная ошибка вне
 * провайдера). Ключ создаётся один раз на модуль; `provide`/`inject`
 * сами ограничивают область видимости деревом компонента.
 */
let chatStateKey: InjectionKey<unknown> | null = null;

export function provideChatState<T extends object>(state: T): T {
  const key = (chatStateKey ??= Symbol("chatState") as InjectionKey<unknown>);
  provide(key, state);
  return state;
}

export function useChatState<T extends object>(): T {
  const state = chatStateKey ? inject(chatStateKey, null) : null;
  if (!state) {
    throw new Error("useChatState(): нет провайдера — вызывать внутри ChatView");
  }
  return state as T;
}
