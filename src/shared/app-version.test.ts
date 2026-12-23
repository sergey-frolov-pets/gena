import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "./app-version";

describe("APP_VERSION", () => {
  it("совпадает с версией в package.json", () => {
    const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});
