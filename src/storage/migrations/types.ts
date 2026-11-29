/**
 * Одна ступень обновления базы IndexedDB.
 *
 * `upgrade()` в `db.ts` больше ничего не знает про сторы: он прогоняет список
 * ступеней по порядку, начиная с той, что новее `oldVersion`. Новая ступень —
 * новый модуль `vN.ts` рядом и строка в `MIGRATIONS`; тест `migrations.test.ts`
 * проверяет, что список идёт подряд и догоняет `DB_VERSION`.
 */
import type { IDBPDatabase, IDBPTransaction, StoreNames } from "idb";
import type { GenaDB } from "../db";

export type MigrationContext = {
  db: IDBPDatabase<GenaDB>;
  tx: IDBPTransaction<GenaDB, StoreNames<GenaDB>[], "versionchange">;
  /** Версия базы, с которой пришёл пользователь: 0 — база создаётся с нуля. */
  oldVersion: number;
};

export type Migration = {
  /** Ступень: совпадает с версией базы, до которой поднимает. */
  version: number;
  /** Что добавляет — по этой строке читается история схемы. */
  name: string;
  run(context: MigrationContext): void;
};
