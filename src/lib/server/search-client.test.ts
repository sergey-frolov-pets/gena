import { afterEach, describe, expect, it, vi } from "vitest";
import { GenaServerClient } from "@/lib/server/gena-server";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("клиент серверного поиска", () => {
  it("кодирует запрос в адресе поиска", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ hits: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const client = new GenaServerClient("http://127.0.0.1:8787", "secret");
    await client.search("срок вклада");
    expect(urls[0]).toContain("/api/search?q=");
    expect(urls[0]).toContain("/api/search?" + new URLSearchParams({ q: "срок вклада" }).toString());
  });
});
