import { beforeEach, describe, expect, it, vi } from "vitest";
import { useNotificationsState } from "./useNotificationsState";
import { DEFAULT_NOTIFICATIONS, NOTIFICATIONS_KEY } from "@/lib/ui/notifications";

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
  vi.stubGlobal("localStorage", memoryStorage());
});

describe("useNotificationsState", () => {
  it("без сохранённого — умолчания", () => {
    const { settings } = useNotificationsState();
    expect(settings.value).toEqual(DEFAULT_NOTIFICATIONS);
  });

  it("patch меняет одно поле и сохраняет остальные", () => {
    const { settings, patch } = useNotificationsState();
    patch({ answer: false });
    expect(settings.value.answer).toBe(false);
    expect(settings.value.onlyHidden).toBe(DEFAULT_NOTIFICATIONS.onlyHidden);
    expect(JSON.parse(globalThis.localStorage.getItem(NOTIFICATIONS_KEY) as string)).toMatchObject({
      answer: false,
    });
  });

  it("повторное чтение видит сохранённое", () => {
    useNotificationsState().patch({ pushAccess: false });
    expect(useNotificationsState().settings.value.pushAccess).toBe(false);
  });

  it("без Notification API разрешение unsupported", () => {
    vi.stubGlobal("Notification", undefined);
    const { permission, refreshPermission } = useNotificationsState();
    expect(permission.value).toBe("unsupported");
    expect(refreshPermission()).toBe("unsupported");
  });
});
