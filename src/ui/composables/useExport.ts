import { getCurrentScope, nextTick, onScopeDispose, ref, watch } from "vue";
import { clampShiftX } from "@/shared/popover-clamp";
import { downloadText, markdownFileName, sessionToMarkdown } from "@/lib/session/session-export";
import type { Message, Session } from "@/storage/types";

/** Отступ меню от края экрана, когда его двигают внутрь. */
export const MD_MENU_MARGIN = 8;
/** Сколько держится галочка «Сохранено» на кнопке. */
export const MD_SAVED_HINT_MS = 1600;
/** События, при которых свободное место под меню меняется. */
const VIEWPORT_EVENTS = ["resize", "orientationchange"] as const;

export interface ExportDeps {
  /** Активный диалог: без него сохранять нечего. Геттер — вызов живёт выше computed. */
  activeSession: () => Session | undefined;
  /** Сообщения диалога из локальной истории. */
  listMessages: (sessionId: string) => Promise<Message[]>;
  /** Открытие этого меню закрывает соседние (быстрый поиск, агенты). */
  closeOthers: () => void;
}

/**
 * Сохранение диалога в файл.
 *
 * «Сохранить в md» — мини-меню у кнопки в шапке: галочка «вместе с размышлениями»
 * и запуск. Галочка не запоминается: каждый раз стартуем без размышлений.
 * Экспорт ответа (md/txt) живёт рядом — он тоже про файлы, а не про диалог.
 */
export function useExport(deps: ExportDeps) {
  /** Короткая вспышка «Сохранено» на кнопке в шапке. */
  const saved = ref(false);
  /** Мини-меню у кнопки «Сохранить в md»: галочка + запуск. */
  const menuOpen = ref(false);
  /** Размышления и вызовы инструментов в файл: каждый раз стартуем с «выкл». */
  const withThoughts = ref(false);
  /** Само меню — нужно, чтобы при открытии подвинуть его внутрь экрана. */
  const menuEl = ref<HTMLElement | null>(null);

  let savedTimer: ReturnType<typeof setTimeout> | undefined;

  function closeMenu(): void {
    menuOpen.value = false;
  }

  /** Кнопка «Сохранить в md» открывает мини-меню: галочка + «Сохранить». */
  function toggleMenu(): void {
    menuOpen.value = !menuOpen.value;
    if (!menuOpen.value) return;
    deps.closeOthers();
    // Каждый раз без размышлений: выбор не запоминаем.
    withThoughts.value = false;
    void nextTick(clampMenu);
  }

  /**
   * Меню висит на `right: 0` от кнопки. На узком экране кнопка стоит не у правого
   * края — меню (240px) уезжает за границу. Сдвигаем внутрь через `transform`.
   *
   * `margin-left` здесь не годится: у элемента с `position: absolute; right: 0`
   * положительный отступ тянет его ВЛЕВО, то есть ровно в обратную сторону от
   * знака `clampShiftX` (>0 — вправо), и меню уезжало ещё дальше за край.
   */
  function clampMenu(): void {
    const el = menuEl.value;
    if (!el) return;
    el.style.transform = "";
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const dx = clampShiftX(r, vw, MD_MENU_MARGIN);
    el.style.transform = dx === 0 ? "" : `translateX(${dx}px)`;
  }

  /** Поворот телефона и ресайз окна меняют свободное место — пересчитываем. */
  function trackViewport(on: boolean): void {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    for (const event of VIEWPORT_EVENTS) {
      if (on) window.addEventListener(event, clampMenu);
      else window.removeEventListener(event, clampMenu);
    }
  }

  watch(menuOpen, (open) => trackViewport(open));
  // Вне компонента (юнит-тесты) скоупа нет — тогда и снимать нечего.
  if (getCurrentScope()) onScopeDispose(() => trackViewport(false));

  /** «Сохранить в md» — локальная история, сервер не нужен. */
  async function saveSessionMarkdown(withThoughtsFlag = false): Promise<void> {
    const session = deps.activeSession();
    if (!session) return;
    menuOpen.value = false;
    const list = await deps.listMessages(session.id);
    downloadText(markdownFileName(session.title), sessionToMarkdown(session, list, { withThoughts: withThoughtsFlag }));
    saved.value = true;
    if (savedTimer !== undefined) clearTimeout(savedTimer);
    savedTimer = setTimeout(() => {
      saved.value = false;
      savedTimer = undefined;
    }, MD_SAVED_HINT_MS);
  }

  /** Скачивание без Clipboard API (http, старые вебвью на телефоне). */
  function downloadBlob(name: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  /** MD — исходный markdown, TXT — видимый текст без иконок таблицы. */
  function downloadReply(message: Message, kind: "md" | "txt", event: MouseEvent): void {
    const host = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const visible = host?.closest(".chat-panel__message")?.querySelector(".chat-panel__content");
    const plain =
      visible instanceof HTMLElement && "innerText" in visible
        ? visible.innerText.trim()
        : message.content;
    const text = kind === "md" ? message.content : plain;
    const type = kind === "md" ? "text/markdown" : "text/plain";
    downloadBlob(`reply.${kind}`, new Blob([text], { type: `${type};charset=utf-8` }));
  }

  return {
    saved,
    menuOpen,
    withThoughts,
    menuEl,
    toggleMenu,
    closeMenu,
    clampMenu,
    saveSessionMarkdown,
    downloadBlob,
    downloadReply,
  };
}
