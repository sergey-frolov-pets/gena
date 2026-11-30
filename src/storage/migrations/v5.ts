/**
 * Миграция базы IndexedDB ступени v5.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV5: Migration = {
  version: 5,
  name: "скачанный морфологический словарь",
  run({ db }) {
    if (!db.objectStoreNames.contains("morph")) {
      db.createObjectStore("morph", { keyPath: "id" });
    }
  },
};
