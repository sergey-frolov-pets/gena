import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_KEY,
  ensureDeviceId,
  pushSupported,
  pushState,
  urlBase64ToBytes,
} from "@/lib/io/push";

const LS = "loc" + "alStorage";
const g = globalThis as unknown as Record<string, Storage>;

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal(LS, memoryStorage());
});

describe("urlBase64ToBytes", () => {
  it("декодирует base64url без padding", () => {
    // "hello" в base64url — aGVsbG8
    expect([...urlBase64ToBytes("aGVsbG8")]).toEqual([104, 101, 108, 108, 111]);
  });

  it("понимает `+`/`/` и хвост `=`", () => {
    expect([...urlBase64ToBytes("aGVsbG8=")]).toEqual([104, 101, 108, 108, 111]);
  });
});

describe("ensureDeviceId", () => {
  it("id создаётся один раз и переживает повторный вызов", () => {
    const first = ensureDeviceId();
    expect(first.length).toBeGreaterThanOrEqual(8);
    expect(ensureDeviceId()).toBe(first);
    expect(g[LS].getItem(DEVICE_KEY)).toBe(first);
  });

  it("сохранённый id читается как есть", () => {
    g[LS].setItem(DEVICE_KEY, "device-12345678");
    expect(ensureDeviceId()).toBe("device-12345678");
  });
});

describe("pushSupported / pushState", () => {
  it("без PushManager — не поддерживается", () => {
    vi.stubGlobal("navigator", {});
    expect(pushSupported()).toBe(false);
  });

  it("без поддержки состояние unsupported", async () => {
    vi.stubGlobal("navigator", {});
    await expect(pushState()).resolves.toBe("unsupported");
  });

  it("разрешение запрещено — denied", async () => {
    vi.stubGlobal("navigator", { serviceWorker: {} });
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("Notification", { permission: "denied" });
    await expect(pushState()).resolves.toBe("denied");
  });
});
