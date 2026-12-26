import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocumentKind, PreparedDocument } from "@/domain/documents";
import { tokenEntries, tokensLoaded } from "./registry";
import { documentForAgent, uncheckableFiles } from "./safe-document";

function doc(kind: DocumentKind, name: string, text: string, data: BlobPart = text): PreparedDocument {
  return { kind, name, text, bytes: 10, truncated: false, data: new Blob([data]), mime: "x/y" };
}

beforeEach(() => {
  tokenEntries.value = [{ id: "1", name: "имя1", value: "Пётр Йолкин", createdAt: 1, updatedAt: 1 }];
  tokensLoaded.value = true;
});
afterEach(() => {
  tokenEntries.value = [];
  tokensLoaded.value = false;
});

it("uncheckableFiles: картинки и файлы без текста", () => {
  const docs = [doc("text", "a.txt", "x"), doc("file", "b.zip", "")];
  expect(uncheckableFiles([], docs, "фото")).toEqual(["b.zip"]);
  expect(uncheckableFiles([1], [], "фото")).toEqual(["фото"]);
  expect(uncheckableFiles([], [docs[0]], "фото")).toEqual([]);
});

describe("documentForAgent", () => {
  it("текстовый файл уходит с токенами, имя тоже", async () => {
    const safe = await documentForAgent(doc("text", "Пётр_Йолкин.txt", "Пётр Йолкин, 40"), { protectedMode: false });
    expect(safe.name).toBe("⟦имя1⟧.txt");
    expect(safe.text).toBe("⟦имя1⟧, 40");
    expect(await safe.data.text()).toBe("⟦имя1⟧, 40");
  });

  it("проверяется весь файл, а не обрезанный текст", async () => {
    const source = { ...doc("text", "a.txt", "начало", "начало … Пётр Йолкин"), truncated: true };
    const safe = await documentForAgent(source, { protectedMode: false });
    expect(await safe.data.text()).toBe("начало … ⟦имя1⟧");
  });

  it("файл в Windows-1251 тоже проверяется", async () => {
    // «Пётр Йолкин» в cp1251.
    const bytes = new Uint8Array([0xcf, 0xb8, 0xf2, 0xf0, 0x20, 0xc9, 0xee, 0xeb, 0xea, 0xe8, 0xed]);
    const safe = await documentForAgent(doc("text", "a.csv", "\ufffd", bytes), { protectedMode: false });
    expect(await safe.data.text()).toBe("⟦имя1⟧");
    expect(safe.text).toBe("⟦имя1⟧");
  });

  it("pdf со значением заменяется текстом, без значения — уходит как есть", async () => {
    const dirty = await documentForAgent(doc("pdf", "a.pdf", "Пётр Йолкин", "%PDF"), { protectedMode: false });
    expect(dirty.name).toBe("a.pdf.txt");
    expect(await dirty.data.text()).toBe("⟦имя1⟧");
    const clean = doc("pdf", "a.pdf", "погода", "%PDF");
    expect((await documentForAgent(clean, { protectedMode: false })).data).toBe(clean.data);
  });

  it("в защищённом диалоге исходный docx не уходит вовсе", async () => {
    const safe = await documentForAgent(doc("docx", "a.docx", "погода", "PK"), { protectedMode: true });
    expect(await safe.data.text()).toBe("погода");
  });
});
