/**
 * Миграция базы IndexedDB ступени v11.
 *
 * Артефакты проекта: описание (что за файл, откуда, когда) и содержимое
 * (Blob) лежат в разных сторах — список читается без выгрузки байтов.
 */
import type { Migration } from "./types";

export const migrationV11: Migration = {
  version: 11,
  name: "артефакты проекта: описания и содержимое",
  run({ db }) {
    if (!db.objectStoreNames.contains("artifacts")) {
      const store = db.createObjectStore("artifacts", { keyPath: "id" });
      store.createIndex("by-project", "projectId");
    }
    if (!db.objectStoreNames.contains("artifactBlobs")) {
      db.createObjectStore("artifactBlobs", { keyPath: "id" });
    }
  },
};
