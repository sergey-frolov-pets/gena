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

let composerGeomKey: InjectionKey<unknown> | null = null;

export function provideChatComposerGeom(geom: ComposerGeom): ComposerGeom {
  const key = (composerGeomKey ??= Symbol("chatComposerGeom") as InjectionKey<unknown>);
  provide(key, geom);
  return geom;
}

export function useChatComposerGeom(): ComposerGeom {
  const geom = composerGeomKey ? inject(composerGeomKey, null) : null;
  if (!geom) {
    throw new Error("useChatComposerGeom(): нет провайдера — вызывать внутри ChatView");
  }
  return geom as ComposerGeom;
}
