/**
 * Миграция базы IndexedDB ступени v9.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV9: Migration = {
  version: 9,
  name: "проекты — группы сессий с общим саммари",
  run({ db }) {
    if (!db.objectStoreNames.contains("projects")) {
      const store = db.createObjectStore("projects", { keyPath: "id" });
      store.createIndex("by-updated", "updatedAt");
    }
  },
};
