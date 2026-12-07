// @vitest-environment jsdom
/**
 * Вложения композера: очередь, лимиты, лайтбокс и окно документа.
 * Модуль вынесен из ChatView — тест держит поведение без экрана и сети.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const imageError = class ImageError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
};
const documentError = class DocumentError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
};

const prepareImage = vi.fn(async (file: File) => ({ dataUrl: `data:${file.name}`, name: file.name }));
const prepareDocument = vi.fn(async (file: File) => ({ name: file.name, text: `text:${file.name}` }));
const downloadMediaFile = vi.fn(async () => undefined);
const shareMediaFile = vi.fn(async () => "shared" as const);
const fetchMediaBlob = vi.fn(async () => "blob:full");
const fetchMediaText = vi.fn(async () => "# заголовок");
const getCachedMedia = vi.fn(() => "");

vi.mock("@/domain/images", () => ({
  ImageError: imageError,
  prepareImage: (file: File) => prepareImage(file),
}));
vi.mock("@/domain/documents", () => ({
  DocumentError: documentError,
  documentKindOf: (file: File) => (file.name.endsWith(".md") ? "md" : null),
  prepareDocument: (file: File) => prepareDocument(file),
}));
vi.mock("@/lib/app/media", () => ({
  downloadMediaFile: (...args: unknown[]) => downloadMediaFile(...(args as [])),
  shareMediaFile: (...args: unknown[]) => shareMediaFile(...(args as [])),
  fetchMediaBlob: (...args: unknown[]) => fetchMediaBlob(...(args as [])),
  fetchMediaText: (...args: unknown[]) => fetchMediaText(...(args as [])),
  getCachedMedia: (...args: unknown[]) => getCachedMedia(...(args as [])),
}));
vi.mock("@/lib/app/store", () => ({ getAgentKey: async () => "key" }));
vi.mock("@/infrastructure/transports", () => ({
  capabilitiesOf: (agent: { media?: boolean } | undefined) => ({ media: agent?.media ?? false }),
}));
vi.mock("@/i18n", () => ({ useLocale: () => ({ t: (key: string) => key }) }));
vi.mock("@/lib/markdown/chat-markdown", () => ({ markdownLabels: () => ({}) }));
vi.mock("@/lib/markdown/text-viewer", () => ({
  viewerKindOf: (name: string) => (name.endsWith(".md") ? "markdown" : null),
  viewerHtml: (kind: string, text: string) => `<p>${kind}:${text}</p>`,
}));

const { useAttachments, MAX_IMAGES } = await import("./useAttachments");

type TestAgent = { media?: boolean; address?: string };

function setup(agent: TestAgent | null = { media: true, address: "http://gena.test" }) {
  const state: { agent: TestAgent | null; grows: number } = { agent, grows: 0 };
  const api = useAttachments({
    activeAgent: () => (state.agent ?? undefined) as never,
    autoGrow: () => {
      state.grows += 1;
    },
  });
  return { api, state };
}

function imageFile(name = "a.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

function mdFile(name = "заметка.md"): File {
  return new File(["# x"], name, { type: "text/markdown" });
}

const attachment = (over: Record<string, unknown> = {}) =>
  ({ kind: "image", name: "a.png", refUrl: "media/a", ...over }) as never;

beforeEach(() => {
  prepareImage.mockClear();
  prepareDocument.mockClear();
  downloadMediaFile.mockClear();
  shareMediaFile.mockClear();
  fetchMediaBlob.mockClear();
  fetchMediaText.mockClear();
  getCachedMedia.mockReset();
  getCachedMedia.mockReturnValue("");
});

describe("useAttachments", () => {
  it("картинки принимает только при объявленном media", async () => {
    const { api, state } = setup({ media: false });
    await api.addFiles([imageFile()]);

    expect(api.pendingImages.value).toHaveLength(0);
    expect(api.attachError.value).toBe("chat.attachError.type");
    expect(state.grows).toBe(1);
  });

  it("документ превращается в текст и рост поля пересчитывается", async () => {
    const { api, state } = setup();
    await api.addFiles([mdFile()]);

    expect(api.pendingDocs.value).toEqual([{ name: "заметка.md", text: "text:заметка.md" }]);
    expect(api.pendingImages.value).toHaveLength(0);
    expect(state.grows).toBe(1);
  });

  it("сверх лимита картинок — ошибка счёта, дальше файлы не читаем", async () => {
    const { api } = setup();
    const files = Array.from({ length: MAX_IMAGES + 1 }, (_, i) => imageFile(`i${i}.png`));
    await api.addFiles(files);

    expect(api.pendingImages.value).toHaveLength(MAX_IMAGES);
    expect(api.attachError.value).toBe("chat.attachError.count");
  });

  it("ошибка подготовки картинки переводится в текст", async () => {
    prepareImage.mockRejectedValueOnce(new imageError("too_large") as never);
    const { api } = setup();
    await api.addFiles([imageFile()]);

    expect(api.attachError.value).toBe("chat.attachError.size");
  });

  it("удаление по индексу чистит ошибку своего вида", async () => {
    const { api } = setup();
    await api.addFiles([imageFile("a.png"), imageFile("b.png")]);
    await api.addFiles([mdFile()]);
    api.attachError.value = "chat.attachError.count";
    api.fileError.value = "chat.fileError.read";

    api.removeImage(0);
    expect(api.pendingImages.value.map((i) => i.dataUrl)).toEqual(["data:b.png"]);
    expect(api.attachError.value).toBe("");

    api.removeDocument(0);
    expect(api.pendingDocs.value).toHaveLength(0);
    expect(api.fileError.value).toBe("");
  });

  it("clearPending очищает очередь и обе ошибки", async () => {
    const { api } = setup();
    await api.addFiles([imageFile(), mdFile()]);
    api.attachError.value = "chat.attachError.count";
    api.fileError.value = "chat.fileError.read";

    api.clearPending();

    expect(api.pendingImages.value).toHaveLength(0);
    expect(api.pendingDocs.value).toHaveLength(0);
    expect(api.attachError.value).toBe("");
    expect(api.fileError.value).toBe("");
  });

  it("вставка без картинок не перехватывает событие", () => {
    const { api } = setup();
    const preventDefault = vi.fn();
    api.onPaste({
      clipboardData: { files: [mdFile()] },
      preventDefault,
    } as unknown as ClipboardEvent);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(api.pendingDocs.value).toHaveLength(0);
  });

  it("лайтбокс берёт картинку из кеша и закрывается по Escape", async () => {
    getCachedMedia.mockReturnValue("blob:cached");
    const { api } = setup();
    await api.openAttachment(attachment());

    expect(api.lightbox.value).toBe("blob:cached");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(api.lightbox.value).toBe("");
  });

  it("лайтбокс догружает байты, если кеш пуст", async () => {
    const { api } = setup();
    await api.openAttachment(attachment());

    expect(fetchMediaBlob).toHaveBeenCalled();
    expect(api.lightbox.value).toBe("blob:full");
  });

  it("без агента документ не открывается и качать нечего", async () => {
    const { api } = setup(null);
    await api.openAttachment(attachment({ kind: "file", name: "отчёт.md" }));

    expect(downloadMediaFile).not.toHaveBeenCalled();
    expect(api.docViewer.value).toBeNull();
  });

  it("окно документа показывает текст и html", async () => {
    const { api } = setup();
    await api.openAttachment(attachment({ kind: "file", name: "отчёт.md" }));

    expect(api.docViewer.value?.text).toBe("# заголовок");
    expect(api.docViewerLoading.value).toBe(false);
    expect(api.docViewerHtml.value).toBe("<p>markdown:# заголовок</p>");
  });

  it("ошибка сети оставляет окно открытым с сообщением", async () => {
    fetchMediaText.mockRejectedValueOnce(new Error("offline") as never);
    const { api } = setup();
    await api.openAttachment(attachment({ kind: "file", name: "отчёт.md" }));

    expect(api.docViewer.value?.attachment).toBeTruthy();
    expect(api.docViewerError.value).toBe("chat.docView.error");
    expect(api.docViewerLoading.value).toBe(false);

    api.closeDocViewer();
    expect(api.docViewer.value).toBeNull();
    expect(api.docViewerError.value).toBe("");
  });
});
