/**
 * Миграция базы IndexedDB ступени v1.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV1: Migration = {
  version: 1,
  name: "агенты, диалоги, сообщения — база первой версии",
  run({ db }) {
    if (!db.objectStoreNames.contains("agents")) {
      db.createObjectStore("agents", { keyPath: "id" });
    }
    if (!db.objectStoreNames.contains("sessions")) {
      const store = db.createObjectStore("sessions", { keyPath: "id" });
      store.createIndex("by-agent", "agentId");
      store.createIndex("by-updated", "updatedAt");
    }
    if (!db.objectStoreNames.contains("messages")) {
      const store = db.createObjectStore("messages", { keyPath: "id" });
      store.createIndex("by-session", "sessionId");
      store.createIndex("by-session-created", ["sessionId", "createdAt"]);
    }
  },
};
