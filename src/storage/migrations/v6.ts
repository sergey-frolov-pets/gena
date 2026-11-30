/**
 * Миграция базы IndexedDB ступени v6.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV6: Migration = {
  version: 6,
  name: "индексы типа и канонизации в справочнике",
  run({ db, tx }) {
    if (db.objectStoreNames.contains("tokens")) {
      const store = tx.objectStore("tokens");
      if (!store.indexNames.contains("by-type")) {
        store.createIndex("by-type", "type");
      }
      if (!store.indexNames.contains("by-canonical-key")) {
        store.createIndex("by-canonical-key", "canonicalKey");
      }
    }
  },
};
