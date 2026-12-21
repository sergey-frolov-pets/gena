/**
 * Миграция базы IndexedDB ступени v12.
 *
 * Комнаты, состав и ручные подписки. Старые сессии и проекты не
 * переписываются: место и комната для них выводятся при чтении.
 * Новые записи остаются на устройстве и в бэкап версии 1 не входят.
 */
import type { Migration } from "./types";

export const migrationV12: Migration = {
  version: 12,
  name: "комнаты, состав участников и ручные подписки",
  run({ db }) {
    if (!db.objectStoreNames.contains("rooms")) {
      const store = db.createObjectStore("rooms", { keyPath: "id" });
      store.createIndex("by-place", "placeId");
      store.createIndex("by-updated", "updatedAt");
    }
    if (!db.objectStoreNames.contains("memberships")) {
      const store = db.createObjectStore("memberships", { keyPath: "id" });
      store.createIndex("by-scope", "scopeKey");
    }
    if (!db.objectStoreNames.contains("subscriptions")) {
      const store = db.createObjectStore("subscriptions", { keyPath: "id" });
      store.createIndex("by-kind", "kind");
    }
  },
};
