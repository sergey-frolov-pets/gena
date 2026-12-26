/**
 * Документ в том виде, в котором его можно отдать агенту.
 *
 * Текст документа и раньше проходил подстановку, но рядом с ним уходил сам
 * файл — с теми же значениями открытым текстом. Байты pdf или docx подстановкой
 * не поправить, поэтому вместо такого файла уходит его текст с токенами.
 *
 * Файлы без извлечённого текста (архивы, слишком большие) и картинки проверить
 * нечем: в защищённом диалоге они не уходят (`uncheckableFiles`), в обычном
 * закрывается только имя.
 */

import type { PreparedDocument } from "@/domain/documents";
import { forAgent, type AgentExitContext } from "./outgoing";
import { replaceValues } from "./registry";

export interface SafeDocumentOptions extends AgentExitContext {
  /** Диалог в защищённом режиме: исходный pdf/docx/xlsx не уходит вовсе. */
  protectedMode: boolean;
}

/**
 * Вложения, которые нельзя проверить на персональные данные: имена файлов и
 * `imagesLabel`, если есть картинки. Защищённый диалог с ними не отправляется.
 */
export function uncheckableFiles(
  images: readonly unknown[],
  docs: readonly PreparedDocument[],
  imagesLabel: string,
): string[] {
  const names = docs.filter((doc) => !doc.text).map((doc) => doc.name);
  return images.length > 0 ? [imagesLabel, ...names] : names;
}

/** Текст файла: UTF-8/UTF-16, а если это не они — Windows-1251 (выгрузки 1С, банков). */
async function decodeText(data: Blob): Promise<string> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}

/** Имя файла: «Иван_Петров.pdf» — то же значение, что «Иван Петров». */
function safeName(name: string, context: AgentExitContext): string {
  const spaced = name.replace(/_/g, " ");
  return replaceValues(spaced).hits > 0
    ? forAgent(spaced, { sessionId: context.sessionId })
    : name;
}

export async function documentForAgent(
  doc: PreparedDocument,
  options: SafeDocumentOptions,
): Promise<PreparedDocument> {
  const name = safeName(doc.name, options);
  if (!doc.text) return { ...doc, name };

  if (doc.kind === "text") {
    // Проверяем файл целиком: `doc.text` обрезан по длине.
    const full = await decodeText(doc.data);
    if (replaceValues(full).hits === 0) {
      return { ...doc, name, text: forAgent(doc.text, options) };
    }
    const mime = "text/plain;charset=utf-8";
    const masked = forAgent(full, options);
    return {
      ...doc,
      name,
      text: masked.slice(0, doc.truncated ? doc.text.length : undefined),
      data: new Blob([masked], { type: mime }),
      mime: doc.mime || mime,
    };
  }

  const text = forAgent(doc.text, options);
  if (!options.protectedMode && replaceValues(doc.text).hits === 0) return { ...doc, name, text };
  const mime = "text/plain;charset=utf-8";
  return { ...doc, name: `${name}.txt`, text, data: new Blob([text], { type: mime }), mime };
}
