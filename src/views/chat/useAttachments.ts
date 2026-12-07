/**
 * Вложения композера: картинки и документы, их просмотр и скачивание.
 *
 * Здесь две половины одного дела. До отправки — очередь картинок и текстовых
 * документов, ошибки подготовки, приём из буфера, перетаскивания и скрепки.
 * После — лайтбокс, окно документа и «Скачать»/«Поделиться» для вложения из
 * ленты. Зависимости приходят геттерами, а всё остальное — библиотеки
 * (`media`, `documents`, `text-viewer`), поэтому модуль не завязан на порядок
 * объявлений в `ChatView`.
 */
import { computed, ref, watch } from "vue";
import { getAgentKey } from "@/lib/app/store";
import { capabilitiesOf } from "@/infrastructure/transports";
import { markdownLabels } from "@/lib/markdown/chat-markdown";
import { useLocale } from "@/i18n";
import {
  DocumentError,
  documentKindOf,
  prepareDocument,
  type PreparedDocument,
} from "@/domain/documents";
import { ImageError, prepareImage, type PreparedImage } from "@/domain/images";
import {
  downloadMediaFile,
  fetchMediaBlob,
  fetchMediaText,
  getCachedMedia,
  shareMediaFile,
} from "@/lib/app/media";
import { viewerHtml, viewerKindOf, type ViewerKind, type ViewerLabels } from "@/lib/markdown/text-viewer";
import type { Agent, MessageAttachment } from "@/storage/types";

/** Больше пяти картинок и пяти документов за раз сервер не ждёт. */
export const MAX_IMAGES = 5;
export const MAX_DOCUMENTS = 5;

export interface AttachmentDeps {
  /** Агент активного диалога; `undefined`, пока агентов нет. */
  activeAgent: () => Agent | undefined;
  /** Пересчитать высоту поля: вложение меняет число строк. */
  autoGrow: () => void;
}

export function useAttachments(deps: AttachmentDeps) {
  const { t } = useLocale();

  /** Изображения, готовые к отправке (полный data-URL живёт только в памяти). */
  const pendingImages = ref<PreparedImage[]>([]);
  /** Документы, из которых уже извлечён текст (уходят в сообщении). */
  const pendingDocs = ref<PreparedDocument[]>([]);
  /** Ошибка подготовки вложения. */
  const attachError = ref("");
  /** Ошибка чтения документа — отдельно от ошибок изображений. */
  const fileError = ref("");
  /** Скрытый input[type=file] для кнопки-скрепки. */
  const fileInput = ref<HTMLInputElement | null>(null);
  /** Просмотр изображения на весь экран. */
  const lightbox = ref("");
  /** Просмотр текстового вложения: markdown, csv/tsv или обычный текст. */
  const docViewer = ref<{ attachment: MessageAttachment; kind: ViewerKind; text: string } | null>(
    null,
  );
  const docViewerLoading = ref(false);
  const docViewerError = ref("");
  /** Номер последнего запроса текста: ответ в закрытое окно не применяем. */
  let docViewerRequest = 0;

  /** Вложения — только если транспорт объявил `media` (сейчас Pico WS). */
  const supportsImages = computed(() => capabilitiesOf(deps.activeAgent()).media);
  const uiLabels = computed(() => markdownLabels(t));

  function attachMessage(code: string): string {
    if (code === "too_large") return t("chat.attachError.size");
    return t("chat.attachError.type");
  }

  function documentErrorMessage(error: unknown): string {
    const code = error instanceof DocumentError ? error.code : "read";
    return t(`chat.fileError.${code}` as never);
  }

  function pickImages(): void {
    fileInput.value?.click();
  }

  function removeDocument(index: number): void {
    pendingDocs.value = pendingDocs.value.filter((_, i) => i !== index);
    fileError.value = "";
  }

  function removeImage(index: number): void {
    pendingImages.value = pendingImages.value.filter((_, i) => i !== index);
    attachError.value = "";
  }

  /** Вложения ушли в отправку — очередь и ошибки начинаются заново. */
  function clearPending(): void {
    pendingImages.value = [];
    pendingDocs.value = [];
    attachError.value = "";
    fileError.value = "";
  }

  async function addFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    attachError.value = "";
    fileError.value = "";
    for (const file of files) {
      // Документ превращаем в текст: сервер Pico принимает в media только картинки.
      if (documentKindOf(file)) {
        if (pendingDocs.value.length >= MAX_DOCUMENTS) {
          fileError.value = t("chat.attachError.count");
          break;
        }
        try {
          const prepared = await prepareDocument(file);
          pendingDocs.value = [...pendingDocs.value, prepared];
        } catch (e) {
          fileError.value = documentErrorMessage(e);
        }
        continue;
      }
      if (pendingImages.value.length >= MAX_IMAGES) {
        attachError.value = t("chat.attachError.count");
        break;
      }
      if (!supportsImages.value) {
        attachError.value = t("chat.attachError.type");
        continue;
      }
      try {
        const prepared = await prepareImage(file);
        pendingImages.value = [...pendingImages.value, prepared];
      } catch (e) {
        attachError.value =
          e instanceof ImageError ? attachMessage(e.code) : t("chat.attachError.type");
      }
    }
    deps.autoGrow();
  }

  async function onFilesPicked(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    await addFiles(Array.from(input.files ?? []));
    input.value = "";
  }

  function onPaste(event: ClipboardEvent): void {
    const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length === 0) return;
    event.preventDefault();
    void addFiles(files);
  }

  function onDrop(event: DragEvent): void {
    const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length === 0) return;
    void addFiles(files);
  }

  /** Скачать вложение из ленты (картинку или документ): байты тянутся по клику. */
  async function downloadAttachment(attachment: MessageAttachment): Promise<void> {
    const agent = deps.activeAgent();
    if (!attachment.refUrl || !agent?.address) return;
    try {
      const key = await getAgentKey(agent);
      await downloadMediaFile(agent.address, key, attachment.refUrl, attachment.name ?? "");
    } catch {
      attachError.value = t("chat.attachDownloadError");
    }
  }

  /** Отдать вложение в системное меню «Поделиться»; браузер не умеет — скачиваем. */
  async function shareAttachment(attachment: MessageAttachment): Promise<void> {
    const agent = deps.activeAgent();
    if (!attachment.refUrl || !agent?.address) return;
    try {
      const key = await getAgentKey(agent);
      const result = await shareMediaFile(
        agent.address,
        key,
        attachment.refUrl,
        attachment.name ?? "",
      );
      if (result === "unsupported") {
        await downloadMediaFile(agent.address, key, attachment.refUrl, attachment.name ?? "");
        attachError.value = t("chat.attachShareUnsupported");
      }
    } catch {
      attachError.value = t("chat.attachShareError");
    }
  }

  /** Полный размер: из кеша blob-URL либо догружаем с авторизацией. */
  async function openAttachment(attachment: MessageAttachment): Promise<void> {
    // Документ в лайтбоксе не показать: текстовые открываем на чтение,
    // остальные (pdf, zip, docx) — на скачивание, как раньше.
    if (attachment.kind === "file") {
      const kind = viewerKindOf(attachment.name ?? "", attachment.mime);
      if (kind) {
        await openDocViewer(attachment, kind);
        return;
      }
      await downloadAttachment(attachment);
      return;
    }
    if (!attachment.thumb && !attachment.refUrl) return;
    const agent = deps.activeAgent();
    if (attachment.refUrl && agent?.address) {
      const cached = getCachedMedia(agent.address, attachment.refUrl);
      if (cached) {
        lightbox.value = cached;
        return;
      }
      try {
        const key = await getAgentKey(agent);
        lightbox.value = await fetchMediaBlob(agent.address, key, attachment.refUrl);
        return;
      } catch {
        // Сервер недоступен — остаётся миниатюра.
      }
    }
    lightbox.value = attachment.thumb ?? "";
  }

  const docViewerLabels = computed<ViewerLabels>(() => ({
    expand: t("chat.docView.expand"),
    collapse: t("chat.docView.collapse"),
    source: t("chat.docView.source"),
    rendered: t("chat.docView.rendered"),
    download: t("chat.attachDownload"),
    share: t("chat.attachShare"),
    close: t("chat.close"),
    loading: t("chat.docView.loading"),
    error: t("chat.docView.error"),
    empty: t("chat.docView.empty"),
  }));

  const docViewerHtml = computed(() =>
    docViewer.value
      ? viewerHtml(docViewer.value.kind, docViewer.value.text, uiLabels.value, {
          name: docViewer.value.attachment.name ?? "",
        })
      : "",
  );

  /**
   * Открыть текстовое вложение на чтение.
   *
   * Байты тянем по клику и только для тех типов, которые есть чем показать:
   * markdown, csv/tsv и обычный текст. Ошибка сети не закрывает модалку —
   * внутри остаётся кнопка «Скачать», чтобы файл не потерялся.
   *
   * Ответ относится к тому окну, которое ещё открыто, — сверяем номер
   * запроса, а не сам объект вложения: в реактивном `docViewer` лежит прокси,
   * и сравнение с исходным объектом всегда давало «не тот».
   */
  async function openDocViewer(
    attachment: MessageAttachment,
    kind: ViewerKind,
  ): Promise<void> {
    const agent = deps.activeAgent();
    if (!attachment.refUrl || !agent?.address) {
      await downloadAttachment(attachment);
      return;
    }
    const request = ++docViewerRequest;
    docViewer.value = { attachment, kind, text: "" };
    docViewerLoading.value = true;
    docViewerError.value = "";
    try {
      const key = await getAgentKey(agent);
      const text = await fetchMediaText(agent.address, key, attachment.refUrl);
      if (request !== docViewerRequest) return;
      docViewer.value = { attachment, kind, text };
    } catch {
      if (request !== docViewerRequest) return;
      docViewerError.value = t("chat.docView.error");
    } finally {
      if (request === docViewerRequest) docViewerLoading.value = false;
    }
  }

  function closeDocViewer(): void {
    // Ответ в закрытое окно не должен вернуть содержимое.
    docViewerRequest += 1;
    docViewer.value = null;
    docViewerLoading.value = false;
    docViewerError.value = "";
  }

  function downloadDocViewer(): void {
    const attachment = docViewer.value?.attachment;
    if (attachment) void downloadAttachment(attachment);
  }

  function shareDocViewer(): void {
    const attachment = docViewer.value?.attachment;
    if (attachment) void shareAttachment(attachment);
  }

  function onLightboxKey(event: KeyboardEvent): void {
    if (event.key === "Escape") lightbox.value = "";
  }

  // Escape закрывает лайтбокс; слушатель живёт только пока он открыт.
  watch(lightbox, (open) => {
    if (open) window.addEventListener("keydown", onLightboxKey, { once: true });
    else window.removeEventListener("keydown", onLightboxKey);
  });

  return {
    // Состояние
    pendingImages,
    pendingDocs,
    attachError,
    fileError,
    fileInput,
    lightbox,
    docViewer,
    docViewerLoading,
    docViewerError,
    // Вычисляемое
    supportsImages,
    docViewerLabels,
    docViewerHtml,
    // Действия
    pickImages,
    addFiles,
    onFilesPicked,
    removeImage,
    removeDocument,
    clearPending,
    onPaste,
    onDrop,
    openAttachment,
    openDocViewer,
    closeDocViewer,
    downloadDocViewer,
    shareDocViewer,
    downloadAttachment,
    shareAttachment,
  };
}

export type AttachmentsApi = ReturnType<typeof useAttachments>;
