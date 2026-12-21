/**
 * Миграция базы IndexedDB ступени v13.
 *
 * Приглашения остаются на устройстве и в бэкап версии 1 не входят.
 * Запечатанный ключ, если он есть, лежит в записи приглашения и в превью
 * не показывается.
 */
import type { Migration } from "./types";

export const migrationV13: Migration = {
  version: 13,
  name: "приглашения мессенджера",
  run({ db }) {
    if (!db.objectStoreNames.contains("invites")) {
      const store = db.createObjectStore("invites", { keyPath: "id" });
      store.createIndex("by-place", "placeId");
    }
  },
};
