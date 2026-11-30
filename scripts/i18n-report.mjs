#!/usr/bin/env node
/**
 * Отчёт о покрытии переводов.
 *
 * Локали кроме английского подмешивают `...en` и переводят то, что успели:
 * непереведённый ключ молча показывает английский текст. Сборка при этом
 * зелёная, поэтому «сколько осталось» не видно ни из тестов, ни из типов.
 *
 * Скрипт читает исходники словарей как текст (TS-модули не исполняются) и
 * считает, какие ключи локали переведены явно, а какие достались от `...en`.
 *
 *   node scripts/i18n-report.mjs          # таблица
 *   node scripts/i18n-report.mjs --json    # машинный вид
 *   node scripts/i18n-report.mjs de hi     # только эти локали, с ключами
 *   node scripts/i18n-report.mjs --strict # код 1, если переведено не всё
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "i18n");
const SOURCE = "en";

/** Ключи плоского словаря в тексте модуля: строки вида `  "ключ":`. */
function keysOf(text) {
  return new Set([...text.matchAll(/^\s{2}"([^"]+)":/gm)].map((match) => match[1]));
}

/** Группы словаря: app, chat, sessions, … — по файлу на группу. */
function groups(locale) {
  const result = new Map();
  for (const file of readdirSync(join(root, locale))) {
    if (!file.endsWith(".ts") || file === "index.ts") continue;
    result.set(file, keysOf(readFileSync(join(root, locale, file), "utf8")));
  }
  return result;
}

/** Словарь токенов — один файл на все локали, блоки `const <locale> = {`. */
function tokenKeys() {
  const text = readFileSync(join(root, "tokens.ts"), "utf8");
  const blocks = new Map();
  const pattern = /^const (\w+) = \{(.*?)^\} as const satisfies/gms;
  for (const match of text.matchAll(pattern)) blocks.set(match[1], keysOf(match[2]));
  return blocks;
}

const base = { groups: groups(SOURCE), tokens: tokenKeys().get(SOURCE) ?? new Set() };
const total = [...base.groups.values()].reduce((sum, set) => sum + set.size, 0) + base.tokens.size;

function report(locale, tokens) {
  const own = groups(locale);
  const missing = [];
  for (const [file, set] of base.groups) {
    const have = own.get(file) ?? new Set();
    for (const key of set) if (!have.has(key)) missing.push(key);
  }
  for (const key of base.tokens) if (!(tokens.get(locale) ?? new Set()).has(key)) missing.push(key);
  let translated = 0;
  for (const set of own.values()) translated += set.size;
  translated += (tokens.get(locale) ?? new Set()).size;
  return { lang: locale, total, translated, missing: missing.sort() };
}

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const strict = args.includes("--strict");
const only = args.filter((arg) => !arg.startsWith("--"));
const tokens = tokenKeys();
const locales = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== SOURCE)
  .map((entry) => entry.name)
  .filter((name) => only.length === 0 || only.includes(name))
  .sort();

const rows = locales.map((locale) => report(locale, tokens));

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const width = Math.max(...rows.map((row) => row.lang.length), 6);
  console.log(`${"язык".padEnd(width)}  переведено  всего  не переведено`);
  for (const row of rows) {
    console.log(
      `${row.lang.padEnd(width)}  ${`${row.translated}/${row.total}`.padEnd(10)}  ${String(row.total).padEnd(5)}  ${row.missing.length}`,
    );
  }
  for (const row of rows) {
    if (row.missing.length === 0 || only.length === 0) continue;
    console.log(`\n${row.lang}: не переведено ${row.missing.length}`);
    for (const key of row.missing) console.log(`  ${key}`);
  }
}

const incomplete = rows.filter((row) => row.missing.length > 0);
if (incomplete.length > 0 && strict) {
  console.error(`\nне переведено: ${incomplete.map((row) => `${row.lang} (${row.missing.length})`).join(", ")}`);
  process.exitCode = 1;
}
