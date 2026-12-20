/**
 * Извлечение текста из вложений: txt/docx/xlsx на настоящих файлах-фикстурах.
 * pdf проверяется только по выбору формата — парсер тянет браузерный воркер.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  documentKindOf,
  documentsToMessage,
  documentToUploads,
  formatBytes,
  MAX_DOCUMENT_BYTES,
  prepareDocument,
} from "./documents";

function fixturePath(name: string): string {
  return fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));
}

async function fixtureFile(name: string, type = ""): Promise<File> {
  const buffer = await readFile(fixturePath(name));
  return new File([new Uint8Array(buffer)], name, { type });
}

describe("documentKindOf", () => {
  it("узнаёт форматы по расширению", () => {
    expect(documentKindOf({ name: "заметки.md" })).toBe("text");
    expect(documentKindOf({ name: "table.CSV" })).toBe("text");
    expect(documentKindOf({ name: "doc.pdf" })).toBe("pdf");
    expect(documentKindOf({ name: "doc.docx" })).toBe("docx");
    expect(documentKindOf({ name: "sheET.xlsx" })).toBe("xlsx");
    expect(documentKindOf({ name: "book.epub" })).toBe("epub");
    expect(documentKindOf({ name: "book.fb2" })).toBe("fb2");
  });

  it("узнаёт epub по MIME без расширения", () => {
    expect(documentKindOf({ name: "book", type: "application/epub+zip" })).toBe("epub");
  });

  it("узнаёт pdf/docx/xlsx по MIME без расширения", () => {
    expect(documentKindOf({ name: "scan", type: "application/pdf" })).toBe("pdf");
    expect(
      documentKindOf({
        name: "file",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ).toBe("docx");
  });

  it("неподдержанный формат не существует — всё прочее это file", () => {
    expect(documentKindOf({ name: "app.exe" })).toBe("file");
    expect(documentKindOf({ name: "archive.zip" })).toBe("file");
    expect(documentKindOf({ name: "photo.png", type: "image/png" })).toBeNull();
  });
});

describe("prepareDocument", () => {
  it("читает текстовый файл", async () => {
    const doc = await prepareDocument(await fixtureFile("note.txt", "text/plain"));
    expect(doc.kind).toBe("text");
    expect(doc.text).toContain("Вторая строка");
    expect(doc.truncated).toBe(false);
  });

  it("достаёт текст из docx (zip + deflate)", async () => {
    const doc = await prepareDocument(await fixtureFile("sample.docx"));
    expect(doc.kind).toBe("docx");
    expect(doc.text).toContain("Привет, Gena & Pico");
    expect(doc.text).toContain("Второй абзац");
    expect(doc.text).toContain("после табуляции");
  });

  it("достаёт строки из xlsx по листам", async () => {
    const doc = await prepareDocument(await fixtureFile("sample.xlsx"));
    expect(doc.kind).toBe("xlsx");
    expect(doc.text).toContain("# Данные");
    expect(doc.text).toContain("Тикер,Цена");
    expect(doc.text).toContain("SBER,270.5");
    expect(doc.text).toContain("# Итоги");
    expect(doc.text).toContain("Итог");
  });

  it("достаёт главы из epub (zip + spine)", async () => {
    const doc = await prepareDocument(await fixtureFile("sample.epub", "application/epub+zip"));
    expect(doc.kind).toBe("epub");
    expect(doc.text).toContain("# Глава первая");
    expect(doc.text).toContain("Привет, Gena & Pico");
    expect(doc.text).toContain("## Глава вторая");
    expect(doc.text).toContain("Финал");
  });

  it("достаёт текст из fb2 (заголовки, стихи, таблицы)", async () => {
    const doc = await prepareDocument(await fixtureFile("sample.fb2"));
    expect(doc.kind).toBe("fb2");
    expect(doc.text).toContain("Первая глава");
    expect(doc.text).toContain("Привет из fb2");
    expect(doc.text).toContain("> Стих первая строка");
    expect(doc.text).toContain("| Тикер | Цена |");
    expect(doc.text).toContain("| SBER | 270.5 |");
    expect(doc.text).toContain("Вложенный текст");
  });

  it("fb2 с незакрытым section — текст выводится, стек не падает", async () => {
    const file = new File(
      [new TextEncoder().encode(
        '<body><section><title><p>Книга</p></title><section><title><p>Глава</p></title><p>Текст</p>',
      )],
      "bad.fb2",
    );
    const doc = await prepareDocument(file);
    expect(doc.kind).toBe("fb2");
    expect(doc.text).toContain("# Книга");
    expect(doc.text).toContain("# Глава");
    expect(doc.text).toContain("Текст");
  });

  it("пустой файл — ошибка empty", async () => {
    const empty = new File(["   \n  "], "empty.txt", { type: "text/plain" });
    await expect(prepareDocument(empty)).rejects.toMatchObject({ code: "empty" });
  });

  it("произвольный файл — kind file, текст не извлекается, data заполнен", async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], "архив.zip", { type: "application/zip" });
    const doc = await prepareDocument(file);
    expect(doc.kind).toBe("file");
    expect(doc.text).toBe("");
    expect(doc.data).toBe(file);
    expect(doc.mime).toBe("application/zip");
  });

  it("файл больше 25 МБ — не ошибка, а large-документ без извлечённого текста", async () => {
    const big = new File([new Uint8Array(10)], "big.txt", { type: "text/plain" });
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    const doc = await prepareDocument(big);
    expect(doc.kind).toBe("file");
    expect(doc.text).toBe("");
    expect(doc.large).toBe(true);
    expect(doc.data).toBe(big);
  });
});

describe("сообщение агенту", () => {
  it("склеивает текст пользователя и содержимое файлов", async () => {
    const doc = await prepareDocument(await fixtureFile("note.txt", "text/plain"));
    const message = documentsToMessage("Смотри файл", [doc]);
    expect(message.startsWith("Смотри файл")).toBe(true);
    expect(message).toContain("=== note.txt");
    expect(message).toContain("Первая строка");
  });

  it("без текста и файлов — пустая строка", () => {
    expect(documentsToMessage("  ", [])).toBe("");
  });

  it("formatBytes печатает читаемый размер", () => {
    expect(formatBytes(512)).toBe("512 Б");
    expect(formatBytes(2048)).toBe("2.0 КБ");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 МБ");
  });
});


describe("documentToUploads", () => {
  function dataUrlBytes(dataUrl: string): number {
    return atob(dataUrl.split(",")[1]).length;
  }

  it("файл до 25 МБ — один upload без полей нарезки", async () => {
    const file = new File([new Uint8Array(1024)], "small.bin", { type: "application/octet-stream" });
    const doc = await prepareDocument(file);
    const uploads = await documentToUploads(doc);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].type).toBeUndefined();
    expect(uploads[0].filename).toBe("small.bin");
    expect(uploads[0].part).toBeUndefined();
  });

  it("файл 26 МБ — нарезан на 2 части с метаданными сборки", async () => {
    const size = 26 * 1024 * 1024;
    const file = new File([new Uint8Array(size)], "big.bin", { type: "application/octet-stream" });
    const doc = await prepareDocument(file);
    expect(doc.large).toBe(true);
    const uploads = await documentToUploads(doc);
    expect(uploads).toHaveLength(2);

    const [a, b] = uploads;
    expect(a.type).toBe("chunk");
    expect(a.part).toBe(1);
    expect(a.parts).toBe(2);
    expect(b.part).toBe(2);
    expect(a.uploadId).toBe(b.uploadId);
    expect(a.totalSize).toBe(size);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Первая часть ровно 25 МБ, вторая — остаток.
    expect(dataUrlBytes(a.dataUrl)).toBe(MAX_DOCUMENT_BYTES);
    expect(dataUrlBytes(b.dataUrl)).toBe(size - MAX_DOCUMENT_BYTES);
  });
});
