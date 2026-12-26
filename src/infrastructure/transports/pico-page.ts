/** Ожидания канала Pico с учётом того, что вкладка может быть в фоне. */

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Вкладка скрыта: телефон может спать, сеть приостановлена — ошибкой это не считаем. */
export function pageHidden(): boolean {
  try {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  } catch {
    return false;
  }
}

/**
 * Дождаться возвращения на вкладку (или просто выждать паузу, если браузера нет).
 * Пока приложение в фоне, попытки переподключения бессмысленны: сеть выключена.
 */
export function whenVisible(ms: number): Promise<void> {
  if (!pageHidden()) {
    return delay(ms);
  }
  return new Promise<void>((resolve) => {
    let done = false;
    const finishWait = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        document.removeEventListener("visibilitychange", onVisible);
      } catch {
        // Документа нет — обработчик и не добавлялся.
      }
      resolve();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") finishWait();
    };
    const timer = setTimeout(finishWait, ms);
    try {
      document.addEventListener("visibilitychange", onVisible);
    } catch {
      finishWait();
    }
  });
}
