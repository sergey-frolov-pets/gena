import { inject, provide, type InjectionKey } from "vue";
import type { useComposer } from "@/ui/composables/useComposer";

/**
 * Геометрия поля ввода, которой владеет `ChatView`.
 *
 * `useComposer` живёт в ChatView (там же, где черновик и замер панели), но
 * нужна и самому полю: `<ChatComposer>` тянет за ручку высоты, сворачивает
 * и разворачивает поле. Чтобы не протаскивать 13 пропсов через контракт
 * состояния, отдаём объект целиком через `provide`.
 *
 * Направление — сверху вниз: провайдер один, `ChatView`. Модуль намеренно
 * не создаёт состояние сам — иначе появился бы второй экземпляр замеров.
 */
export type ComposerGeom = ReturnType<typeof useComposer>;

/**
 * Ключ — на уровне модуля, а не лениво при первом `provide`.
 *
 * Ленивый ключ ломался на горячей замене: `provide` клал значение под старый
 * `Symbol`, модуль пересоздавался с `null`, и `inject` в дочернем компоненте
 * получал `null` при живом провайдере — экран падал с «нет провайдера».
 * Константа модуля живёт столько же, сколько провайдер и потребитель.
 */
const chatComposerGeomKey = Symbol("chatComposerGeom") as InjectionKey<ComposerGeom>;

export function provideChatComposerGeom(geom: ComposerGeom): ComposerGeom {
  provide(chatComposerGeomKey, geom);
  return geom;
}

export function useChatComposerGeom(): ComposerGeom {
  const geom = inject(chatComposerGeomKey, null);
  if (!geom) {
    throw new Error("useChatComposerGeom(): нет провайдера — вызывать внутри ChatView");
  }
  return geom;
}
