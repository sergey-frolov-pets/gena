/**
 * Миграция базы IndexedDB ступени v4.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV4: Migration = {
  version: 4,
  name: "справочник подстановок",
  run({ db }) {
    if (!db.objectStoreNames.contains("tokens")) {
      const store = db.createObjectStore("tokens", { keyPath: "id" });
      store.createIndex("by-name-key", "nameKey", { unique: true });
      store.createIndex("by-updated", "updatedAt");
    }
  },
};
