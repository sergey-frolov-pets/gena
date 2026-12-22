/**
 * Все ступени схемы IndexedDB по порядку.
 *
 * Версия базы — длина истории, а не отдельное число: `DB_VERSION` считается
 * отсюда (`db.ts`), поэтому забыть поднять версию вместе с новой ступенью
 * нельзя — тест `migrations.test.ts` это ловит.
 */
import type { Migration, MigrationContext } from "./types";
import { migrationV1 } from "./v1";
import { migrationV10 } from "./v10";
import { migrationV11 } from "./v11";
import { migrationV12 } from "./v12";
import { migrationV13 } from "./v13";
import { migrationV14 } from "./v14";
import { migrationV2 } from "./v2";
import { migrationV3 } from "./v3";
import { migrationV4 } from "./v4";
import { migrationV5 } from "./v5";
import { migrationV6 } from "./v6";
import { migrationV7 } from "./v7";
import { migrationV8 } from "./v8";
import { migrationV9 } from "./v9";

export type { Migration, MigrationContext } from "./types";

export const MIGRATIONS: Migration[] = [
  migrationV1,
  migrationV2,
  migrationV3,
  migrationV4,
  migrationV5,
  migrationV6,
  migrationV7,
  migrationV8,
  migrationV9,
  migrationV10,
  migrationV11,
  migrationV12,
  migrationV13,
  migrationV14,
];

/** Версия базы = последняя ступень. */
export const DB_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/**
 * Прогнать ступени новее `oldVersion`.
 *
 * Порядок важен: ступень v6 добавляет индексы стору, созданному в v4, поэтому
 * просто перебираем список — каждая ступень сама проверяет, чего ещё нет.
 */
export function runMigrations(context: MigrationContext): void {
  for (const migration of MIGRATIONS) {
    if (migration.version <= context.oldVersion) continue;
    migration.run(context);
  }
}
