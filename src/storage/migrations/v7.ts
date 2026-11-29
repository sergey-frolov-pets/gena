/**
 * Миграция базы IndexedDB ступени v7.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV7: Migration = {
  version: 7,
  name: "журнал отправок — только метаданные",
  run({ db }) {
    if (!db.objectStoreNames.contains("audit")) {
      const store = db.createObjectStore("audit", { keyPath: "id" });
      store.createIndex("by-created-at", "createdAt");
    }
  },
};
