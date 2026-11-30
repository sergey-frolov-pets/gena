/**
 * Миграция базы IndexedDB ступени v3.
 *
 * Каждый шаг идемпотентен: создаёт сторы и индексы, которых ещё нет.
 * Данные существующих сторов не трогаются — обновление не должно терять
 * диалоги и справочник.
 */
import type { Migration } from "./types";

export const migrationV3: Migration = {
  version: 3,
  name: "очередь реплик, ждущих ответа агента",
  run({ db }) {
    if (!db.objectStoreNames.contains("queue")) {
      db.createObjectStore("queue", { keyPath: "id" });
    }
  },
};
