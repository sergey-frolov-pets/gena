/**
 * Сеть и уход со страницы: индикатор «онлайн», подбор брошенного хода при
 * возвращении сети, предупреждение при закрытии вкладки во время ответа.
 *
 * Слушатели вешаются в `setup` компоузбла и снимаются при размонтировании.
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

export interface ConnectionDeps {
  /** Идёт ли ход в диалоге: только тогда спрашиваем подтверждение ухода. */
  liveTurnCount: () => number;
  activeSessionId: () => string | null;
  resumePending: (sessionId: string) => void | Promise<void>;
}

export function useConnection(deps: ConnectionDeps) {
  const online: Ref<boolean> = ref(typeof navigator === "undefined" ? true : navigator.onLine);

  function onOnline(): void {
    online.value = true;
    // Сеть вернулась — сразу пробуем подобрать ответ брошенного хода.
    const id = deps.activeSessionId();
    if (id) void deps.resumePending(id);
  }

  function onOffline(): void {
    online.value = false;
  }

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (deps.liveTurnCount() === 0) return;
    event.preventDefault();
    event.returnValue = "";
  }

  onMounted(() => {
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeunload", onBeforeUnload);
  });

  onBeforeUnmount(() => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("beforeunload", onBeforeUnload);
  });

  return { online };
}
