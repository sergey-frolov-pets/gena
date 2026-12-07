import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_HEADER, deviceId, withDeviceHeader } from "@/lib/io/device-id";

/** Подставное хранилище: в тестах окружение node, localStorage нет. */
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

/** В node свойство localStorage только для чтения — подменяем через defineProperty. */
function setStorage(value: Storage | undefined) {
  if (value === undefined) {
    Reflect.deleteProperty(globalThis, "localStorage");
    return;
  }
  Object.defineProperty(globalThis, "localStorage", {
    value,
    configurable: true,
    writable: true,
  });
}

describe("device-id", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    setStorage(undefined);
  });

  it("выдаёт id и запоминает его в хранилище", async () => {
    const storage = fakeStorage();
    setStorage(storage);
    const { deviceId: fresh } = await import("@/lib/io/device-id");

    const id = fresh();
    expect(id).toBeTruthy();
    expect(storage.getItem("gena.device.v1")).toBe(id);
  });

  it("второй вызов в одной вкладке отдаёт тот же id", () => {
    setStorage(fakeStorage());
    expect(deviceId()).toBe(deviceId());
  });

  it("берёт готовый id из хранилища, а не создаёт новый", async () => {
    setStorage(fakeStorage({ "gena.device.v1": "laptop-42" }));
    const mod = await import("@/lib/io/device-id");
    expect(mod.deviceId()).toBe("laptop-42");
  });

  it("работает, когда хранилище недоступно (приватный режим)", async () => {
    setStorage({
      getItem: () => {
        throw new Error("запрещено");
      },
      setItem: () => {
        throw new Error("запрещено");
      },
    } as unknown as Storage);
    const mod = await import("@/lib/io/device-id");
    expect(mod.deviceId()).toBeTruthy();
  });

  it("ставит заголовок и не перебивает уже заданный", () => {
    setStorage(fakeStorage());
    const headers = withDeviceHeader(new Headers());
    expect(headers.get(DEVICE_HEADER)).toBe(deviceId());

    const custom = new Headers({ [DEVICE_HEADER]: "explicit" });
    expect(withDeviceHeader(custom).get(DEVICE_HEADER)).toBe("explicit");
  });
});
