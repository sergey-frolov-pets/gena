/**
 * Обновление с текущей базы v11 не должно терять диалоги.
 *
 * Снимок собирается руками: к моменту теста список ступеней уже включает v13,
 * поэтому открыть «базу 11» через `getDb` нельзя.
 */
import { afterEach, describe, expect, it } from "vitest";
import { closeDb, getDb, getSession, listSessions } from "./db";
import { dialogOpenContract } from "@/domain/messenger/dialog-open";
import { LOCAL_PLACE_ID } from "@/domain/messenger/place";

const DB_NAME = "gena";

function openV11(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 11);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("agents", { keyPath: "id" });
      const sessions = db.createObjectStore("sessions", { keyPath: "id" });
      sessions.createIndex("by-agent", "agentId");
      sessions.createIndex("by-updated", "updatedAt");
      const messages = db.createObjectStore("messages", { keyPath: "id" });
      messages.createIndex("by-session", "sessionId");
      messages.createIndex("by-session-created", ["sessionId", "createdAt"]);
      db.createObjectStore("usage", { keyPath: "agentId" });
      db.createObjectStore("queue", { keyPath: "id" });
      const tokens = db.createObjectStore("tokens", { keyPath: "id" });
      tokens.createIndex("by-name-key", "nameKey", { unique: true });
      tokens.createIndex("by-updated", "updatedAt");
      tokens.createIndex("by-type", "type");
      tokens.createIndex("by-canonical-key", "canonicalKey");
      db.createObjectStore("morph", { keyPath: "id" });
      const audit = db.createObjectStore("audit", { keyPath: "id" });
      audit.createIndex("by-created-at", "createdAt");
      db.createObjectStore("servers", { keyPath: "id" });
      const projects = db.createObjectStore("projects", { keyPath: "id" });
      projects.createIndex("by-updated", "updatedAt");
      const artifacts = db.createObjectStore("artifacts", { keyPath: "id" });
      artifacts.createIndex("by-project", "projectId");
      db.createObjectStore("artifactBlobs", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function put(db: IDBDatabase, store: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("обновление базы 11 → 12", () => {
  it("сохраняет локальный и серверный диалог и выводит их место", async () => {
    const old = await openV11();
    await put(old, "sessions", {
      id: "local-1",
      agentId: "agent-1",
      title: "Локальный",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
      pinned: true,
    });
    await put(old, "sessions", {
      id: "server-1",
      agentId: "agent-1",
      title: "На сервере",
      createdAt: 1,
      updatedAt: 3,
      messageCount: 2,
      projectId: "p1",
      serverId: "remote-1",
      serverRef: "srv1",
    });
    old.close();

    const db = await getDb();
    expect(db.version).toBe(13);
    expect(db.objectStoreNames.contains("invites")).toBe(true);
    expect(db.objectStoreNames.contains("rooms")).toBe(true);
    expect(db.objectStoreNames.contains("memberships")).toBe(true);
    expect(db.objectStoreNames.contains("subscriptions")).toBe(true);

    const sessions = await listSessions();
    expect(sessions.map((session) => session.id).sort()).toEqual(["local-1", "server-1"]);

    const local = await getSession("local-1");
    const remote = await getSession("server-1");
    expect(local?.pinned).toBe(true);
    expect(dialogOpenContract(local!).place).toEqual({ kind: "local", placeId: LOCAL_PLACE_ID });
    expect(dialogOpenContract(remote!).place).toEqual({
      kind: "server",
      placeId: "srv1",
      remoteSessionId: "remote-1",
    });
    expect(dialogOpenContract(remote!).roomKind).toBe("project");
  });
});
