/**
 * Видимая область окна: на телефоне клавиатура ужимает `visualViewport`,
 * и всё, что привязано к низу экрана, должно это учитывать.
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

export interface UseViewportOptions {
  /** Вызывается после каждого изменения видимой области: прокрутка, позиции меню. */
  onSync?: () => void;
}

export interface UseViewportResult {
  /** Нижняя граница видимой области в координатах страницы: ниже неё клавиатура. */
  keyboardBottom: Ref<number>;
  /** Пересчитать вручную (например, после смены раскладки). */
  syncViewport: () => void;
}

export function useViewport(options: UseViewportOptions = {}): UseViewportResult {
  const keyboardBottom = ref(typeof window === "undefined" ? 800 : window.innerHeight);

  function syncViewport(): void {
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    const height = viewport?.height ?? window.innerHeight;
    const offset = viewport?.offsetTop ?? 0;
    keyboardBottom.value = offset + height;
    // CSS-переменная для высот, которые нельзя посчитать в JS.
    document.documentElement.style.setProperty("--app-vvh", `${Math.round(height)}px`);
    options.onSync?.();
  }

  onMounted(() => {
    syncViewport();
    window.visualViewport?.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
  });

  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener("resize", syncViewport);
    window.visualViewport?.removeEventListener("scroll", syncViewport);
    window.removeEventListener("resize", syncViewport);
  });

  return { keyboardBottom, syncViewport };
}
