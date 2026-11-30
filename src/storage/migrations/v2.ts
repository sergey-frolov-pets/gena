/**
 * Миграция базы IndexedDB ступени v2.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV2: Migration = {
  version: 2,
  name: "счётчик вызовов агента за сутки",
  run({ db }) {
    if (!db.objectStoreNames.contains("usage")) {
      db.createObjectStore("usage", { keyPath: "agentId" });
    }
  },
};
