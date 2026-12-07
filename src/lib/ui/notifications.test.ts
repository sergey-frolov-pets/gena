import { beforeEach, describe, expect, it } from "vitest";
import {
  ANSWER_NOTICE_GAP_MS,
  DEFAULT_NOTIFICATIONS,
  loadNotificationSettings,
  noticeBody,
  notifyAnswer,
  NOTIFICATIONS_KEY,
  notificationPermission,
  resetAnswerNoticeThrottle,
  saveNotificationSettings,
  shouldNotifyAnswer,
  type AnswerNoticeDeps,
  type NotificationSettings,
} from "@/lib/ui/notifications";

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

const allowed: NotificationSettings = { ...DEFAULT_NOTIFICATIONS };

beforeEach(() => {
  resetAnswerNoticeThrottle();
});

describe("настройки уведомлений", () => {
  it("без хранилища — умолчания", () => {
    expect(loadNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATIONS);
  });

  it("сохранение и чтение", () => {
    const storage = memoryStorage();
    saveNotificationSettings({ ...DEFAULT_NOTIFICATIONS, onlyHidden: false }, storage);
    expect(loadNotificationSettings(storage).onlyHidden).toBe(false);
  });

  it("битый JSON — умолчания, а не падение", () => {
    const storage = memoryStorage();
    storage.setItem(NOTIFICATIONS_KEY, "{не json");
    expect(loadNotificationSettings(storage)).toEqual(DEFAULT_NOTIFICATIONS);
  });

  it("небулевы поля заменяются умолчаниями", () => {
    const storage = memoryStorage();
    storage.setItem(NOTIFICATIONS_KEY, JSON.stringify({ answer: "да", onlyHidden: false }));
    const settings = loadNotificationSettings(storage);
    expect(settings.answer).toBe(true);
    expect(settings.onlyHidden).toBe(false);
  });
});

describe("разрешение браузера", () => {
  it("без Notification API — unsupported", () => {
    expect(notificationPermission(undefined)).toBe("unsupported");
  });

  it("permission пробрасывается как есть", () => {
    expect(notificationPermission({ permission: "granted" })).toBe("granted");
    expect(notificationPermission({ permission: "denied" })).toBe("denied");
    expect(notificationPermission({ permission: "default" })).toBe("default");
  });
});

describe("политика показа", () => {
  it("выключено — не показываем", () => {
    expect(shouldNotifyAnswer({ ...allowed, answer: false }, "granted", true)).toBe(false);
  });

  it("нет разрешения — не показываем", () => {
    expect(shouldNotifyAnswer(allowed, "default", true)).toBe(false);
    expect(shouldNotifyAnswer(allowed, "denied", true)).toBe(false);
  });

  it("только в фоне: видимая вкладка молчит", () => {
    expect(shouldNotifyAnswer(allowed, "granted", false)).toBe(false);
  });

  it("«только в фоне» выключено — показываем и в видимой вкладке", () => {
    const settings = { ...allowed, onlyHidden: false };
    expect(shouldNotifyAnswer(settings, "granted", false)).toBe(true);
  });
});

describe("текст уведомления", () => {
  it("пробелы и переводы строк схлопываются", () => {
    expect(noticeBody("  Готово:\n\nтесты  143/143  ")).toBe("Готово: тесты 143/143");
  });

  it("длинный ответ обрезается с многоточием", () => {
    const body = noticeBody("слово ".repeat(80), 40);
    expect(body.length).toBeLessThanOrEqual(40);
    expect(body.endsWith("…")).toBe(true);
  });

  it("пустой ответ — пустая строка", () => {
    expect(noticeBody("   \n ")).toBe("");
  });
});

describe("notifyAnswer", () => {
  it("видимая вкладка — тоста нет", () => {
    const shown: string[] = [];
    const sent = notifyAnswer(
      { sessionId: "s1", agentName: "Пико", text: "Ответ" },
      { settings: allowed, permission: "granted", hidden: false, show: (t) => void shown.push(t) },
    );
    expect(sent).toBe(false);
    expect(shown).toEqual([]);
  });

  it("фоновая вкладка — тост с именем агента и текстом", () => {
    const shown: Array<[string, string, string]> = [];
    const sent = notifyAnswer(
      { sessionId: "s1", agentName: "Пико", text: "Готово: 143/143" },
      {
        settings: allowed,
        permission: "granted",
        hidden: true,
        show: (title, body, tag) => void shown.push([title, body, tag]),
      },
    );
    expect(sent).toBe(true);
    expect(shown).toEqual([["Gena · Пико", "Готово: 143/143", "gena-answer-s1"]]);
  });

  it("защищённый режим — только общая фраза, без текста ответа", () => {
    let body = "";
    notifyAnswer(
      { sessionId: "s1", agentName: "Пико", text: "токен X", generic: true },
      {
        settings: allowed,
        permission: "granted",
        hidden: true,
        show: (_t, b) => void (body = b),
      },
    );
    expect(body).not.toContain("токен");
  });

  it("два ответа в одном диалоге подряд — один тост", () => {
    const shown: string[] = [];
    const deps: AnswerNoticeDeps = {
      settings: allowed,
      permission: "granted",
      hidden: true,
      now: 1_000,
      show: (text: string) => void shown.push(text),
    };
    expect(notifyAnswer({ sessionId: "s1", text: "первый" }, deps)).toBe(true);
    expect(notifyAnswer({ sessionId: "s1", text: "второй" }, deps)).toBe(false);
    expect(shown).toHaveLength(1);
  });

  it("после паузы троттлинга снова показываем", () => {
    const shared: AnswerNoticeDeps = {
      settings: allowed,
      permission: "granted",
      hidden: true,
      show: () => {},
    };
    expect(notifyAnswer({ sessionId: "s1", text: "первый" }, { ...shared, now: 0 })).toBe(true);
    expect(
      notifyAnswer({ sessionId: "s1", text: "второй" }, { ...shared, now: ANSWER_NOTICE_GAP_MS }),
    ).toBe(true);
  });
});
