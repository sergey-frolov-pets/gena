#!/usr/bin/env node
/**
 * Проверка слоёв и циклов импортов во фронтенде Gena.
 *
 * Что делает:
 *   1. Строит граф импортов по src/**; алиасы `@/` считаются корнем src.
 *   2. Ищет циклы (сильные связные компоненты > 1 узла) — это всегда ошибка.
 *   3. Проверяет запрещённые направления между слоями (см. LAYERS ниже).
 *
 * Запуск: node scripts/check-layers.mjs [--json]
 * Код возврата: 0 — чисто, 1 — есть циклы или нарушения слоёв.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(rootDir, "src");

/** Слой файла — первый каталог внутри src; неизвестные каталоги считаются `lib`. */
const LAYER_OF = {
  shared: "shared",
  domain: "domain",
  application: "application",
  infrastructure: "infrastructure",
  storage: "infrastructure",
  ui: "ui",
  components: "ui",
  composables: "ui",
  views: "views",
  App: "views",
  main: "views",
  i18n: "lib",
  lib: "lib",
  constants: "lib",
  crypto: "lib",
  analytics: "lib",
  plugins: "lib",
  env: "lib",
  style: "lib",
};

/**
 * Кому можно импортировать: слой → разрешённые источники.
 * Правило простое: зависимости идут внутрь, от представления к домену.
 */
const ALLOWED = {
  shared: ["shared"],
  domain: ["shared"],
  lib: ["domain", "lib", "shared"],
  application: ["domain", "lib", "infrastructure", "shared"],
  infrastructure: ["domain", "lib", "shared"],
  ui: ["application", "domain", "infrastructure", "lib", "shared", "ui"],
  views: ["ui", "application", "domain", "infrastructure", "lib", "shared"],
};

const EXTENSIONS = [".ts", ".vue", ".js", ".mjs", ".json"];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__pycache__") continue;
      walk(path, out);
    } else if (EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      out.push(path);
    }
  }
  return out;
}

const files = walk(srcDir);
const known = new Set(files);

/** Разрешение относительного или алиасного пути до реального файла из списка. */
function resolveImport(fromFile, spec) {
  let base;
  if (spec.startsWith("@/")) base = join(srcDir, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else return null;

  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext)];
  if (!spec.endsWith(".vue") && !spec.endsWith(".ts")) {
    candidates.push(join(base, "index.ts"), join(base, "index.vue"));
  }
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate;
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // нет такого файла — пробуем следующий вариант
    }
  }
  return null;
}

/** `import … from "x"`, `export … from "x"`, `import type … from "x"` — со флагом «только тип». */
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;]*?)\bfrom\s*["']([^"']+)["']/g;
/** Импорт ради побочного эффекта: `import "x"`. */
const SIDE_EFFECT_RE = /(?:^|\n)\s*import\s*["']([^"']+)["']/g;

/** Граф только по значимым (не `import type`) связям — циклы считаем по нему. */
const graph = new Map();
/** Полный граф, включая типы, — для статистики. */
const fullGraph = new Map();
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const deps = new Set();
  const all = new Set();
  for (const match of text.matchAll(IMPORT_RE)) {
    const typeOnly = Boolean(match[1]);
    const target = resolveImport(file, match[3]);
    if (!target || target === file) continue;
    all.add(target);
    if (!typeOnly) deps.add(target);
  }
  for (const match of text.matchAll(SIDE_EFFECT_RE)) {
    const target = resolveImport(file, match[1]);
    if (!target || target === file) continue;
    all.add(target);
    deps.add(target);
  }
  graph.set(file, deps);
  fullGraph.set(file, all);
}

function layerOf(file) {
  const rel = relative(srcDir, file);
  const top = rel.split(sep)[0];
  const key = top.replace(/\.[^.]+$/, "");
  return LAYER_OF[key] ?? "lib";
}

/** Циклы: сильные связные компоненты алгоритма Тарьяна. */
function findCycles() {
  let index = 0;
  const stack = [];
  const onStack = new Set();
  const indexOf = new Map();
  const lowOf = new Map();
  const cycles = [];

  function connect(node) {
    indexOf.set(node, index);
    lowOf.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);

    for (const next of graph.get(node) ?? []) {
      if (!indexOf.has(next)) {
        connect(next);
        lowOf.set(node, Math.min(lowOf.get(node), lowOf.get(next)));
      } else if (onStack.has(next)) {
        lowOf.set(node, Math.min(lowOf.get(node), indexOf.get(next)));
      }
    }

    if (lowOf.get(node) === indexOf.get(node)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) cycles.push(component);
    }
  }

  for (const node of graph.keys()) if (!indexOf.has(node)) connect(node);
  return cycles.map((component) => component.map((file) => relative(rootDir, file)).sort());
}

const cycles = findCycles();
const violations = [];
for (const [file, deps] of graph) {
  if (/\.test\.ts$/.test(file)) continue;
  const from = layerOf(file);
  for (const dep of deps) {
    const to = layerOf(dep);
    const allowed = ALLOWED[from] ?? [];
    if (from === to) continue;
    if (!allowed.includes(to)) {
      violations.push({
        from,
        to,
        file: relative(rootDir, file),
        target: relative(rootDir, dep),
      });
    }
  }
}

const keyOf = (item) => item.from + "->" + item.to + ":" + item.file + "=>" + item.target;
const baselinePath = join(rootDir, "scripts", "layer-baseline.json");
const writeBaseline = process.argv.includes("--write-baseline");

let baseline = null;
if (!writeBaseline) {
  try {
    baseline = new Set(JSON.parse(readFileSync(baselinePath, "utf8")).violations);
  } catch {
    baseline = null;
  }
}

const fresh = baseline ? violations.filter((item) => !baseline.has(keyOf(item))) : violations;
const resolved = baseline
  ? [...baseline].filter((key) => !violations.some((item) => keyOf(item) === key))
  : [];

if (writeBaseline) {
  const data = {
    note: "Нарушения слоёв, существовавшие до введения проверки. Новые запрещены; список можно сокращать.",
    violations: violations.map(keyOf).sort(),
  };
  writeFileSync(baselinePath, JSON.stringify(data, null, 2) + "\n");
  console.log("базовая линия записана: " + violations.length + " → scripts/layer-baseline.json");
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ files: files.length, cycles, violations }, null, 2));
} else {
  console.log(`файлов: ${files.length}, связей: ${[...graph.values()].reduce((n, set) => n + set.size, 0)}`);
  if (cycles.length === 0) console.log("циклы: нет");
  else {
    console.log(`циклы: ${cycles.length}`);
    for (const cycle of cycles) console.log(`  ${cycle.join(" ↔ ")}`);
  }
  if (violations.length === 0) console.log("слои: нарушений нет");
  else {
    const tail = baseline ? ", из них новых " + fresh.length : "";
    console.log("слои: нарушений " + violations.length + tail);
    const shown = fresh.slice(0, 20);
    for (const item of shown) console.log("  " + item.from + " → " + item.to + ": " + item.file + " ⇒ " + item.target);
    if (fresh.length > shown.length) console.log("  …и ещё " + (fresh.length - shown.length));
    if (resolved.length > 0) {
      console.log("исправлено с прошлого раза: " + resolved.length + " — обновите базовую линию (--write-baseline)");
    }
  }
}

process.exitCode = cycles.length > 0 || fresh.length > 0 ? 1 : 0;
