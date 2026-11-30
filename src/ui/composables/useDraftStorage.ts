/**
 * Черновик диалога в `localStorage`.
 *
 * Ключ зависит от диалога и проекта: у «нового» диалога свой черновик
 * в каждом проекте. Запись с задержкой — иначе на каждый символ.
 */
import { type Ref } from "vue";

export interface DraftStorageDeps {
  draft: Ref<string>;
  activeSessionId: () => string | null;
  activeProjectId: () => string | null;
  autoGrow: () => void | Promise<void>;
  draftKey: (sessionId: string | null, projectId: string | null) => string;
  readStoredText: (storage: Storage, key: string) => string;
  writeStoredText: (storage: Storage, key: string, value: string) => void;
}

export function useDraftStorage(deps: DraftStorageDeps) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  function readText(key: string): string {
    return deps.readStoredText(window.localStorage, key);
  }

  function writeText(key: string, value: string): void {
    deps.writeStoredText(window.localStorage, key, value);
  }

  function currentKey(): string {
    return deps.draftKey(deps.activeSessionId(), deps.activeProjectId());
  }

  /** Сохранить с задержкой: 200 мс — человек ещё печатает. */
  function saveDraftSoon(): void {
    if (timer) clearTimeout(timer);
    const key = currentKey();
    const value = deps.draft.value;
    timer = setTimeout(() => {
      writeText(key, value);
    }, 200);
  }

  /** Восстановить черновик диалога (или «нового» — свой на каждый проект). */
  function restoreDraft(id: string | null): void {
    deps.draft.value = readText(deps.draftKey(id, deps.activeProjectId()));
    void deps.autoGrow();
  }

  /** Записать немедленно — перед закрытием вкладки/уходом со страницы. */
  function flushDraft(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    writeText(currentKey(), deps.draft.value);
  }

  return { readText, writeText, saveDraftSoon, restoreDraft, flushDraft };
}
