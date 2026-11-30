#!/usr/bin/env node
/**
 * Аудит слоёв и циклов импортов.
 *
 * Правила — как в плане рефакторинга:
 *   domain         не импортирует ui, components, composables, views, application, infrastructure;
 *   infrastructure не импортирует ui, components, composables, views;
 *   остальным — можно.
 *
 * Импорты «только типы» (`import type … from`) проверяются отдельно: они
 * исчезают при сборке и петлю во время работы не создают, но связанность
 * показывают — поэтому печатаются списком, а не валят прогон.
 *
 * Отдельно ищем циклы по рабочим импортам: модуль A импортирует B, B через
 * цепочку — A. Сборка такие петли переживает, но порядок инициализации
 * становится неочевидным, а импорт любой части кольца тянет всё кольцо.
 *
 *   node scripts/check-layers.mjs            # нарушения и циклы, код 1 если есть
 *   node scripts/check-layers.mjs --cycles   # только циклы
 *   node scripts/check-layers.mjs --types    # только импорты типов между слоями
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const EXTENSIONS = [".ts", ".vue", ".mjs", ".js"];

const UI = ["ui", "components", "composables", "views"];

/** Кому куда нельзя. */
const BANS = new Map([
  ["domain", [...UI, "application", "infrastructure"]],
  ["infrastructure", [...UI]],
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (EXTENSIONS.some((ext) => entry.name.endsWith(ext))) out.push(path);
  }
  return out;
}

/** Импорт: откуда, куда и только ли типы. */
function importsOf(file) {
  const text = readFileSync(file, "utf8");
  const found = new Map();
  const statement = /\b(?:import|export)\s+(type\s+)?[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s*["']([^"']+)["']/gs;
  for (const match of text.matchAll(statement)) {
    const specifier = match[2] ?? match[3] ?? match[4];
    if (!specifier) continue;
    const typeOnly = Boolean(match[1]);
    // Если тот же модуль импортирован ещё и как значение — считаем рабочей связью.
    found.set(specifier, (found.get(specifier) ?? true) && typeOnly);
  }
  return [...found].map(([specifier, typeOnly]) => ({ specifier, typeOnly }));
}

/** Строка импорта → файл внутри src (или null: внешний пакет). */
function resolveImport(fromFile, specifier) {
  let base;
  if (specifier.startsWith("@/")) base = join(src, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(fromFile), specifier);
  else return null;

  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext)];
  candidates.push(...EXTENSIONS.map((ext) => join(base, "index" + ext)));
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // нет такого файла — пробуем следующий вариант
    }
  }
  return null;
}

/** Граф: файл → рёбра. `runtimeOnly` — без импортов только типов. */
function buildGraph(runtimeOnly) {
  const graph = new Map();
  for (const file of walk(src)) {
    const edges = [];
    for (const { specifier, typeOnly } of importsOf(file)) {
      if (runtimeOnly && typeOnly) continue;
      const target = resolveImport(file, specifier);
      if (target && target !== file) edges.push(target);
    }
    graph.set(file, edges);
  }
  return graph;
}

const layerOf = (file) => relative(src, file).split(/[\\/]/)[0];
const isTest = (file) => /\.test\.[jt]s$/.test(file) || relative(src, file).startsWith("test/");

function layerViolations() {
  const runtime = buildGraph(true);
  const full = buildGraph(false);
  const errors = [];
  const typeOnly = [];

  for (const [file, targets] of full) {
    if (isTest(file)) continue;
    const from = layerOf(file);
    const banned = BANS.get(from);
    if (!banned) continue;
    const runtimeTargets = new Set(runtime.get(file) ?? []);
    for (const target of targets) {
      const to = layerOf(target);
      if (!banned.includes(to)) continue;
      const line = `${relative(root, file)} → ${relative(root, target)}  (${from} → ${to})`;
      (runtimeTargets.has(target) ? errors : typeOnly).push(line);
    }
  }
  return { errors, typeOnly };
}

/** Сильно связные компоненты (Тарьян); больше одного узла — кольцо. */
function cycles(graph) {
  let counter = 0;
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const found = [];

  const visit = (node) => {
    indices.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);

    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      if (!indices.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)));
      }
    }

    if (low.get(node) === indices.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) found.push(component.map((file) => relative(root, file)).sort());
    }
  };

  for (const node of graph.keys()) if (!indices.has(node)) visit(node);
  return found.sort((a, b) => b.length - a.length);
}

const args = process.argv.slice(2);
const onlyCycles = args.includes("--cycles");
const onlyTypes = args.includes("--types");

const cycleList = cycles(buildGraph(true));
const { errors, typeOnly } = onlyCycles ? { errors: [], typeOnly: [] } : layerViolations();

if (onlyTypes) {
  for (const line of typeOnly) console.log(`типы: ${line}`);
} else {
  if (errors.length > 0) {
    console.log(`нарушения слоёв (${errors.length}):`);
    for (const line of errors) console.log(`  ${line}`);
  }
  if (cycleList.length > 0) {
    console.log(`\nциклы рабочих импортов (${cycleList.length}):`);
    cycleList.forEach((component, index) => {
      console.log(`  ${index + 1}) ${component.length} модулей в кольце:`);
      for (const file of component) console.log(`     ${file}`);
    });
  }
  if (typeOnly.length > 0) {
    console.log(`\nимпорты только типов между слоями (${typeOnly.length}):`);
    for (const line of typeOnly) console.log(`  ${line}`);
  }
  if (errors.length === 0 && cycleList.length === 0) console.log("слои и циклы: чисто");
}

process.exit(errors.length > 0 || cycleList.length > 0 ? 1 : 0);
