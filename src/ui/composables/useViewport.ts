/**
 * Видимая область окна: на телефоне клавиатура ужимает `visualViewport`,
 * и всё, что привязано к низу экрана, должно это учитывать.
 *
 * Пока клавиатура едет, браузер шлёт resize и scroll пачками. Пересчёт
 * собирается в один кадр, а повтор с той же высотой и смещением пропускается:
 * иначе лента и высота приложения дёргаются на каждом событии.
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
  let frame = 0;
  let lastHeight = -1;
  let lastOffset = -1;

  function applyViewport(): void {
    frame = 0;
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    const height = Math.round(viewport?.height ?? window.innerHeight);
    const offset = Math.round(viewport?.offsetTop ?? 0);
    if (height === lastHeight && offset === lastOffset) return;
    lastHeight = height;
    lastOffset = offset;
    keyboardBottom.value = offset + height;
    // CSS-переменная для высот, которые нельзя посчитать в JS.
    document.documentElement.style.setProperty("--app-vvh", `${height}px`);
    options.onSync?.();
  }

  function syncViewport(): void {
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    applyViewport();
  }

  function scheduleViewport(): void {
    if (typeof window === "undefined" || frame) return;
    frame = window.requestAnimationFrame(applyViewport);
  }

  onMounted(() => {
    syncViewport();
    window.visualViewport?.addEventListener("resize", scheduleViewport);
    window.visualViewport?.addEventListener("scroll", scheduleViewport);
    window.addEventListener("resize", scheduleViewport);
  });

  onBeforeUnmount(() => {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    window.visualViewport?.removeEventListener("resize", scheduleViewport);
    window.visualViewport?.removeEventListener("scroll", scheduleViewport);
    window.removeEventListener("resize", scheduleViewport);
  });

  return { keyboardBottom, syncViewport };
}
