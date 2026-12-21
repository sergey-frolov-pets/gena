/**
 * Дисциплина ступеней схемы.
 *
 * Список ступеней — единственное место, где описана история IndexedDB, и по
 * нему же считается версия базы. Ошибка в нумерации (пропуск, дубль, забытая
 * строка в `MIGRATIONS`) — это молча не применённое изменение схемы, поэтому
 * проверяем механику списка отдельно от самих данных.
 */
import { describe, expect, it } from "vitest";
import { DB_VERSION, MIGRATIONS } from "./migrations";
import { getDb, closeDb } from "./db";

describe("список ступеней", () => {
  it("идёт подряд с 1 без пропусков и дублей", () => {
    const versions = MIGRATIONS.map((migration) => migration.version);
    expect(versions).toEqual(versions.map((_, index) => index + 1));
  });

  it("версия базы равна последней ступени", () => {
    expect(DB_VERSION).toBe(MIGRATIONS[MIGRATIONS.length - 1]?.version);
  });

  it("у каждой ступени есть описание", () => {
    for (const migration of MIGRATIONS) {
      expect(migration.name.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("новая база", () => {
  it("получает все сторы из истории ступеней", async () => {
    const db = await getDb();
    const stores = [...db.objectStoreNames].sort();
    expect(stores).toEqual(
      [
        "agents",
        "artifactBlobs",
        "artifacts",
        "audit",
        "messages",
        "morph",
        "occurrences",
        "invites",
        "memberships",
        "projects",
        "queue",
        "rooms",
        "servers",
        "sessions",
        "subscriptions",
        "tokens",
        "usage",
      ].sort(),
    );
    await closeDb();
  });
});
