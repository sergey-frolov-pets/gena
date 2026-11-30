/**
 * Артефакты проекта: файлы, которые проект производит и которыми делится.
 *
 * Артефакт помнит, откуда он взялся (сессия, сообщение, загрузка), поэтому
 * из списка можно вернуться к источнику. Содержимое лежит рядом с проектом:
 * у локального — в IndexedDB, у серверного — в блобах сервера.
 */

export type ArtifactKind = "text" | "image" | "document" | "archive" | "other";

export type ArtifactStorage = "local" | "server";

/** Куда ведёт «к источнику»: диалог и сообщение; сервер — если локальной копии нет. */
export interface ArtifactSource {
  sessionId?: string;
  messageId?: string;
  /** id записи сервера (`servers`): по нему читается история, когда копии нет. */
  serverId?: string;
}

/** Сообщение серверной сессии в окне «к источнику». */
export interface SourceMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: number;
  /** Размышления модели — окно рисует их курсивом. */
  thought?: boolean;
}

export interface Artifact {
  id: string;
  projectId: string;
  sessionId?: string;
  messageId?: string;
  /** Откуда файл: выгрузка сообщения, ответ агента или ручная загрузка. */
  origin?: "message" | "agent" | "upload";
  name: string;
  kind?: ArtifactKind;
  mime?: string;
  bytes: number;
  sha256?: string;
  /** Версия растёт, когда в проекте появляется файл с тем же именем. */
  version: number;
  note?: string;
  pinned?: boolean;
  author?: string;
  createdAt: number;
  /** Где лежит содержимое; в интерфейсе — бейдж «сервер» или «локально». */
  storage?: ArtifactStorage;
}

/** Настройка лимитов — серверная; клиент только показывает. */
export interface ArtifactLimits {
  maxFileBytes: number;
  maxPerProject: number;
  maxTotalBytes: number;
}

export interface ArtifactStats {
  projectCount: number;
  projectBytes: number;
  totalCount: number;
  totalBytes: number;
}

/** Что нужно, чтобы сохранить файл в проект. */
export interface ArtifactInput {
  name: string;
  blob: Blob;
  mime?: string;
  kind?: ArtifactKind;
  sessionId?: string;
  messageId?: string;
  origin?: "message" | "agent" | "upload";
  note?: string;
  pinned?: boolean;
}

/** Запись содержимого в IndexedDB: описание и байты живут раздельно. */
export interface ArtifactBlobRecord {
  id: string;
  blob: Blob;
  sha256: string;
  bytes: number;
}

const KIND_BY_EXT: Record<string, ArtifactKind> = {
  md: "text",
  txt: "text",
  csv: "text",
  json: "text",
  xml: "text",
  log: "text",
  yml: "text",
  yaml: "text",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  bmp: "image",
  pdf: "document",
  doc: "document",
  docx: "document",
  xls: "document",
  xlsx: "document",
  ppt: "document",
  pptx: "document",
  odt: "document",
  ods: "document",
  zip: "archive",
  gz: "archive",
  tar: "archive",
  "7z": "archive",
};

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

/** Тип артефакта: mime важнее расширения, присланный kind — подсказка. */
export function artifactKind(
  kind: string | undefined,
  mime: string | undefined,
  name: string,
): ArtifactKind {
  const type = (mime ?? "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml"
  ) {
    return "text";
  }
  if (
    type === "application/pdf" ||
    type.startsWith("application/vnd.openxmlformats") ||
    type.startsWith("application/msword") ||
    type.startsWith("application/vnd.ms-") ||
    type.startsWith("application/vnd.oasis")
  ) {
    return "document";
  }
  if (type === "application/zip" || type.startsWith("application/gzip")) return "archive";
  const byExt = KIND_BY_EXT[extensionOf(name)];
  if (byExt) return byExt;
  if (kind === "text" || kind === "image" || kind === "document" || kind === "archive") {
    return kind;
  }
  return "other";
}

/** «12 КБ», «1,4 МБ» — как в списке файлов, без лишних знаков. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded).replace(".", ",")} ${units[unit]}`;
}

/** Имя файла без пути и управляющих символов; пустое заменяется. */
export function cleanArtifactName(name: string): string {
  const value = String(name ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\/]+/g, "-")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 200);
  return value || "артефакт";
}
