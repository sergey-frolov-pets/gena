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
});
