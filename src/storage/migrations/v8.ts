/**
 * Миграция базы IndexedDB ступени v8.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV8: Migration = {
  version: 8,
  name: "серверная часть Gena: адрес и токен",
  run({ db }) {
    if (!db.objectStoreNames.contains("servers")) {
      db.createObjectStore("servers", { keyPath: "id" });
    }
  },
};
