/**
 * Миграция базы IndexedDB ступени v10.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV10: Migration = {
  version: 10,
  name: "вхождения токенов: где стоял токен и что было на этом месте",
  run({ db }) {
    if (!db.objectStoreNames.contains("occurrences")) {
      const store = db.createObjectStore("occurrences", { keyPath: "id" });
      store.createIndex("by-session", "sessionId");
      store.createIndex("by-entity", "entityId");
      store.createIndex("by-message", "messageId");
    }
  },
};
