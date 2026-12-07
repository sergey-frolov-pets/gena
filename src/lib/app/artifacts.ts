/**
 * Артефакты проекта на клиенте.
 *
 * Где лежит файл, решает проект: серверный проект хранит артефакты на сервере
 * (общие для всех, у кого есть доступ), локальный — в IndexedDB этого
 * устройства. Список показывает и то, и другое, помечая источник.
 *
 * Здесь же — мини-zip: без внешних пакетов, метод store (без сжатия).
 * Для отчётов и выгрузок этого хватает, а зависимость не нужна.
 */
import { getServer } from "@/storage/db";
import {
  deleteArtifactBlob,
  deleteArtifactRecord,
  getArtifactBlob,
  listArtifactsByProject,
  putArtifact,
  putArtifactBlob,
} from "@/storage/db";
import { clientFor, type GenaServerClient, type ServerArtifact, type ServerMessage } from "@/lib/server/gena-server";
import { cleanArtifactName, extensionOf, formatBytes } from "@/domain/artifact";
import type {
  Artifact,
  ArtifactInput,
  ArtifactLimits,
  ArtifactStats,
  SourceMessage,
} from "@/domain/artifact";
import type { Message, Project, Session } from "@/storage/types";

export interface ArtifactList {
  items: Artifact[];
  stats?: ArtifactStats;
  limits?: ArtifactLimits;
  /** Серверный список не пришёл — показываем локальные и предупреждение. */
  error?: string;
}

/** Проект живёт на сервере: файлы кладём туда, а не в браузер. */
export function isServerProject(project: Project): boolean {
  return Boolean(project.serverId && project.remoteId);
}

async function serverClient(project: Project): Promise<GenaServerClient | null> {
  if (!project.serverId) return null;
  const server = await getServer(project.serverId);
  if (!server) return null;
  return clientFor(server);
}

/** base64 из Blob — формат поля `data` в JSON сервера. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** sha256 в hex: по нему сервер склеивает одинаковые файлы в один блоб. */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function toArtifact(remote: ServerArtifact): Artifact {
  return { ...remote, storage: "server" };
}

/** Сохранить файл в проект: сервер или локальное хранилище. */
export async function saveArtifact(project: Project, input: ArtifactInput): Promise<Artifact> {
  const name = cleanArtifactName(input.name);
  const mime = input.mime || input.blob.type || "application/octet-stream";
  if (isServerProject(project)) {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    const remote = await client.putArtifact(project.remoteId!, {
      name,
      data: await blobToBase64(input.blob),
      mime,
      kind: input.kind,
      sessionId: input.sessionId,
      messageId: input.messageId,
      origin: input.origin ?? "upload",
      note: input.note,
      pinned: input.pinned,
    });
    return toArtifact(remote);
  }

  const sha256 = await sha256Hex(input.blob);
  const existing = await listArtifactsByProject(project.id);
  let version = 1;
  for (const item of existing) {
    if (item.name.toLowerCase() === name.toLowerCase() && item.version >= version) {
      version = item.version + 1;
    }
  }
  const artifact: Artifact = {
    id: "a_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16),
    projectId: project.id,
    sessionId: input.sessionId,
    messageId: input.messageId,
    origin: input.origin ?? "upload",
    name,
    kind: input.kind,
    mime,
    bytes: input.blob.size,
    sha256,
    version,
    note: input.note,
    pinned: input.pinned,
    author: "локально",
    createdAt: Date.now(),
    storage: "local",
  };
  await putArtifact(artifact);
  await putArtifactBlob({
    id: artifact.id,
    blob: input.blob,
    sha256,
    bytes: artifact.bytes,
  });
  return artifact;
}

/** Список артефактов проекта: локальные всегда, серверные — если проект серверный. */
export async function listProjectArtifacts(project: Project): Promise<ArtifactList> {
  const local = (await listArtifactsByProject(project.id)).map(
    (item) => ({ ...item, storage: "local" as const }),
  );
  if (!isServerProject(project)) {
    return {
      items: local,
      stats: localStats(local),
    };
  }
  try {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    const answer = await client.listArtifacts(project.remoteId!);
    return {
      items: [...local, ...answer.items.map(toArtifact)],
      stats: answer.stats,
      limits: answer.limits,
    };
  } catch (error) {
    return {
      items: local,
      stats: localStats(local),
      error: error instanceof Error ? error.message : "сервер проекта недоступен",
    };
  }
}

function localStats(items: Artifact[]): ArtifactStats {
  const bytes = items.reduce((sum, item) => sum + item.bytes, 0);
  return { projectCount: items.length, projectBytes: bytes, totalCount: items.length, totalBytes: bytes };
}

/** Содержимое артефакта: с сервера — запросом, локально — из IndexedDB. */
export async function readArtifact(project: Project, artifact: Artifact): Promise<Blob> {
  if (artifact.storage === "server") {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    return client.fetchArtifact(project.remoteId!, artifact.id);
  }
  const blob = await getArtifactBlob(artifact.id);
  if (!blob) throw new Error("файл артефакта не найден в этом браузере");
  return blob;
}

export async function deleteArtifact(project: Project, artifact: Artifact): Promise<void> {
  if (artifact.storage === "server") {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    await client.removeArtifact(project.remoteId!, artifact.id);
    return;
  }
  await deleteArtifactRecord(artifact.id);
  await deleteArtifactBlob(artifact.id);
}

export async function updateArtifactMeta(
  project: Project,
  artifact: Artifact,
  patch: { name?: string; note?: string; pinned?: boolean },
): Promise<Artifact> {
  if (artifact.storage === "server") {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    const remote = await client.patchArtifact(project.remoteId!, artifact.id, patch);
    return toArtifact(remote);
  }
  const next: Artifact = {
    ...artifact,
    ...(patch.name !== undefined ? { name: cleanArtifactName(patch.name) } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
  };
  await putArtifact(next);
  return next;
}

/** Скачать один файл в браузере. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadArtifact(project: Project, artifact: Artifact): Promise<void> {
  const blob = await readArtifact(project, artifact);
  downloadBlob(artifact.name, blob);
}

/** Zip: серверный проект отдаёт сервер, локальный собираем сами. */
export async function downloadArtifactsZip(
  project: Project,
  artifacts: Artifact[],
): Promise<void> {
  const name = `${cleanArtifactName(project.name)}-artifacts.zip`;
  if (isServerProject(project) && artifacts.length > 0 && artifacts.every((item) => item.storage === "server")) {
    const client = await serverClient(project);
    if (!client) throw new Error("сервер проекта не найден");
    downloadBlob(name, await client.fetchArtifactZip(project.remoteId!, artifacts.map((item) => item.id)));
    return;
  }
  const entries: ZipEntry[] = [];
  for (const artifact of artifacts) {
    entries.push({ name: artifact.name, blob: await readArtifact(project, artifact) });
  }
  downloadBlob(name, await buildZip(entries));
}

// ---------- Мини-zip (метод store) ----------

interface ZipEntry {
  name: string;
  blob: Blob;
}

let crcTable: Uint32Array | null = null;

function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | (Math.floor(date.getSeconds() / 2) & 0x1f);
  const day = ((date.getFullYear() - 1980) & 0x7f) << 9 | ((date.getMonth() + 1) & 0x0f) << 5 | (date.getDate() & 0x1f);
  return { time, date: day };
}

/** Собрать zip без сжатия: быстро и без зависимостей. */
export async function buildZip(entries: ZipEntry[]): Promise<Blob> {
  const now = dosDateTime(new Date());
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: ArrayBuffer[] = [];
  const used = new Map<string, number>();
  let offset = 0;

  for (const entry of entries) {
    const data = new Uint8Array(await entry.blob.arrayBuffer());
    const base = cleanArtifactName(entry.name);
    const key = base.toLowerCase();
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    let name = base;
    if (count > 1) {
      const ext = extensionOf(base);
      name = ext ? `${base.slice(0, -(ext.length + 1))} (${count}).${ext}` : `${base} (${count})`;
    }
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 имена
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, now.time, true);
    lv.setUint16(12, now.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    parts.push(local.buffer as ArrayBuffer, data.buffer as ArrayBuffer);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, now.time, true);
    cv.setUint16(14, now.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd.buffer as ArrayBuffer);

    offset += local.length + data.length;
  }

  const centralSize = central.reduce((sum, item) => sum + item.byteLength, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...parts, ...central, end.buffer as ArrayBuffer], { type: "application/zip" });
}

// ---------- Артефакт из сообщения ----------

function slug(name: string): string {
  const value = name
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return value || "ответ";
}

/** Ответ агента в markdown: тот же вид, что у выгрузки диалога. */
export function messageMarkdown(message: Message, session?: Session): string {
  const head = session ? `# ${session.title}\n\n` : "";
  const role = message.role === "user" ? "Вы" : "Агент";
  return `${head}**${role}**\n\n${message.content}\n`;
}

/** Сохранить сообщение как markdown-артефакт проекта. */
export async function saveMessageAsArtifact(
  project: Project,
  session: Session,
  message: Message,
): Promise<Artifact> {
  const blob = new Blob([messageMarkdown(message, session)], {
    type: "text/markdown;charset=utf-8",
  });
  return saveArtifact(project, {
    name: `${slug(session.title)}.md`,
    blob,
    mime: "text/markdown",
    kind: "text",
    sessionId: session.id,
    messageId: message.id,
    origin: "message",
    note: `Из диалога «${session.title}»`,
  });
}

/** Подпись размера и лимита — для индикатора в панели артефактов. */
export function limitsLabel(limits?: ArtifactLimits): string {
  if (!limits) return "";
  return `до ${formatBytes(limits.maxFileBytes)} на файл · ${limits.maxPerProject} файлов`;
}

/** Владелец сервера может менять лимиты артефактов; гость — нет. */
export async function canEditProjectLimits(project: Project): Promise<boolean> {
  if (!project.serverId) return false;
  const server = await getServer(project.serverId);
  return server?.lastCheck?.role === "owner";
}

/** Сохранить новые лимиты на сервере проекта. */
export async function saveProjectLimits(
  project: Project,
  limits: ArtifactLimits,
): Promise<ArtifactLimits> {
  const client = await serverClient(project);
  if (!client) throw new Error("сервер проекта не найден");
  return client.setArtifactLimits(limits);
}

/**
 * Сообщения серверной сессии для окна «к источнику».
 *
 * Служебные вызовы инструментов не показываем: они занимают экран и ничего
 * не объясняют. Размышления оставляем, но помечаем флагом — окно рисует их
 * курсивом. Пустые сообщения (бывает у сорванных ответов) пропускаем.
 */
export function sourceMessagesFor(messages: ServerMessage[]): SourceMessage[] {
  const out: SourceMessage[] = [];
  for (const message of messages) {
    if (message.kind === "tool_calls") continue;
    const content = String(message.content ?? "");
    if (!content.trim()) continue;
    out.push({
      id: message.id,
      role: message.role,
      content,
      createdAt: message.createdAt,
      thought: message.kind === "thought",
    });
  }
  return out;
}
