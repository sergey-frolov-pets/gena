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
 * провайдера). Ключ — константа модуля: ленивое создание при первом
 * `provide` ломается на горячей замене (провайдер держит старый `Symbol`,
 * модуль отдаёт новый — `inject` возвращает null при живом провайдере).
 */
const chatStateKey = Symbol("chatState") as InjectionKey<object>;

export function provideChatState<T extends object>(state: T): T {
  provide(chatStateKey, state);
  return state;
}

export function useChatState<T extends object>(): T {
  const state = inject<object | null>(chatStateKey, null);
  if (!state) {
    throw new Error("useChatState(): нет провайдера — вызывать внутри ChatView");
  }
  return state as T;
}
