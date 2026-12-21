import { afterEach, describe, expect, it, vi } from "vitest";
import { GenaServerClient } from "@/lib/server/gena-server";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("клиент git проекта", () => {
  it("читает файл и сохраняет доработку по адресу проекта", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return jsonResponse({ path: "notes/plan.txt", rev: "abc1234", content: "текст" }, 201);
      }),
    );
    const client = new GenaServerClient("http://127.0.0.1:8787", "secret");
    await client.getProjectGitFile("proj-1", "notes/plan.txt", "abc1234");
    await client.saveProjectGitFile("proj-1", {
      path: "notes/plan.txt",
      content: "текст",
      base: "abc1234",
      message: "правка",
    });
    expect(urls[0]).toContain("/api/projects/proj-1/git/file?path=notes%2Fplan.txt&rev=abc1234");
    expect(urls[1]).toContain("/api/projects/proj-1/git/file");
  });

  it("читает журнал коммитов и zip папки", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        if (String(input).includes("/git/zip")) {
          return new Response(new Blob(["zip"]), { status: 200 });
        }
        return jsonResponse({ items: [{ rev: "abc1234", author: "Анна", at: 1, message: "черновик" }] });
      }),
    );
    const client = new GenaServerClient("http://127.0.0.1:8787", "secret");
    const log = await client.projectGitLog("proj-1");
    const zip = await client.fetchProjectGitZip("proj-1", "notes");
    expect(log.items[0]?.message).toBe("черновик");
    expect(zip.size).toBeGreaterThan(0);
    expect(urls[0]).toContain("/api/projects/proj-1/git/log");
    expect(urls[1]).toContain("/api/projects/proj-1/git/zip?path=notes");
  });
});
