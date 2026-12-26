#!/usr/bin/env node
/**
 * Примеры протокола Pico, записанные с настоящего кода GenaClaw.
 *
 *   node scripts/pico-fixtures.mjs ../GenaClaw           # перезаписать server.json
 *   node scripts/pico-fixtures.mjs ../GenaClaw --check   # код 1, если формат разошёлся
 *
 * Кадры Gena берутся из src/test/fixtures/pico/client.json, ответы сервера
 * пишутся в server.json рядом. Нужен Go. Программа записи подкладывается в
 * модуль GenaClaw через `-overlay`, поэтому файлы GenaClaw не меняются.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(scriptsDir, "..", "src", "test", "fixtures", "pico");
const serverFile = join(fixturesDir, "server.json");
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const target = args.find((arg) => !arg.startsWith("--"));

if (!target || !existsSync(join(target, "pkg", "channels", "pico", "pico.go"))) {
  console.error("Укажите папку GenaClaw: node scripts/pico-fixtures.mjs <папка> [--check]");
  process.exit(2);
}
const genaclaw = resolve(target);
const tmp = mkdtempSync(join(tmpdir(), "pico-fixtures-"));

try {
  const replace = {
    [join(genaclaw, "cmd", "pico-fixtures", "main.go")]: join(scriptsDir, "pico-fixtures", "main.go"),
  };
  // В GenaClaw 2aa16a1 builtin.go вызывает selectorCommand(), а файла с ней в
  // репозитории нет, и модуль не собирается. На протокол команда не влияет:
  // подставляем пустую, пока её не добавят.
  const commandsDir = join(genaclaw, "pkg", "commands");
  const sources = readdirSync(commandsDir)
    .filter((name) => name.endsWith(".go"))
    .map((name) => readFileSync(join(commandsDir, name), "utf8"))
    .join("\n");
  if (sources.includes("selectorCommand()") && !sources.includes("func selectorCommand(")) {
    const stub = join(tmp, "selector_stub.go");
    writeFileSync(
      stub,
      "package commands\n\nfunc selectorCommand() Definition { return Definition{} }\n",
    );
    replace[join(commandsDir, "zz_selector_stub.go")] = stub;
  }
  const overlay = join(tmp, "overlay.json");
  writeFileSync(overlay, JSON.stringify({ Replace: replace }));

  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: genaclaw, encoding: "utf8" }).trim();
  const output = join(tmp, "server.json");
  execFileSync(
    "go",
    ["run", "-overlay", overlay, "./cmd/pico-fixtures", join(fixturesDir, "client.json"), commit, output],
    { cwd: genaclaw, stdio: ["ignore", "ignore", "inherit"] },
  );
  const recorded = readFileSync(output, "utf8");

  if (checkOnly) {
    const withoutCommit = (text) => JSON.stringify({ ...JSON.parse(text), genaclaw: "" });
    if (withoutCommit(recorded) !== withoutCommit(readFileSync(serverFile, "utf8"))) {
      console.error(`Формат GenaClaw ${commit} разошёлся с server.json: перезапишите и посмотрите diff.`);
      process.exitCode = 1;
    } else {
      console.log(`server.json совпадает с GenaClaw ${commit}`);
    }
  } else {
    writeFileSync(serverFile, recorded);
    console.log(`Записано с GenaClaw ${commit}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
