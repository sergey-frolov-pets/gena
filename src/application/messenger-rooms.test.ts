// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessions } from "@/lib/app/store";
import { clientFor } from "@/lib/server/gena-server";
import { closeDb, getSession, listMemberships, listRooms } from "@/storage/db";
import type { GenaServer } from "@/domain/session";
import { createLocalChannelRoom, createPeopleRoomSession, createServerRoom, searchServers } from "./messenger-rooms";

vi.mock("@/lib/server/gena-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/gena-server")>()),
  clientFor: vi.fn(),
}));

function server(id: string): GenaServer {
  return { id, name: id, url: "http://127.0.0.1:9", sealedToken: "", createdAt: 1, updatedAt: 1 };
}

const serverRoom = { id: "r1", kind: "channel" as const, title: "Смена", createdBy: "o", createdAt: 1, updatedAt: 1 };

beforeEach(() => {
  vi.mocked(clientFor).mockReset();
});

afterEach(async () => {
  sessions.value = [];
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase("gena");
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("создание комнат", () => {
  it("локальный канал записан вместе с владельцем, нулевые лимиты не пишутся", async () => {
    const room = await createLocalChannelRoom({
      placeId: "local",
      title: "Смена",
      sessionId: "s1",
      memberIds: ["a", "b"],
      capTokens: 0,
      capMoney: 2,
      ownerName: "Вы",
    });
    const [stored] = await listRooms();
    expect(stored).toMatchObject({ id: room.id, kind: "channel", sessionId: "s1", capMoney: 2 });
    expect(stored).not.toHaveProperty("capTokens");
    expect(stored?.engage).toEqual([{ memberId: "a" }, { memberId: "b" }]);
    expect(await listMemberships("channel", room.id)).toMatchObject([{ status: "owner", name: "Вы" }]);
  });

  it("на сервере модели добавляются до перечня", async () => {
    const calls: unknown[][] = [];
    vi.mocked(clientFor).mockResolvedValue({
      createPeopleRoom: async (input: unknown) => (calls.push(["create", input]), serverRoom),
      addPeopleRoomModel: async (...args: unknown[]) => void calls.push(["model", ...args]),
      patchPeopleRoom: async (...args: unknown[]) => void calls.push(["patch", ...args]),
    } as never);
    await createServerRoom(server("srv"), {
      kind: "channel",
      title: "Смена",
      models: [{ id: "a", name: "А" }],
      capTokens: 5,
      capMoney: 0,
    });
    expect(calls).toEqual([
      ["create", { kind: "channel", title: "Смена" }],
      ["model", "r1", "a", "А"],
      ["patch", "r1", { engage: [{ memberId: "a" }], capTokens: 5, capMoney: 0 }],
    ]);
  });

  it("диалог комнаты сервера помнит комнату и место", async () => {
    const session = await createPeopleRoomSession(serverRoom, "srv", "a");
    expect(await getSession(session.id)).toMatchObject({ title: "Смена", serverRef: "srv", tags: ["people-room:r1"] });
    expect(sessions.value[0]).toMatchObject({ id: session.id, serverRef: "srv" });
  });
});

it("молчащий сервер не прячет совпадения остальных", async () => {
  vi.mocked(clientFor).mockImplementation(async (item) => {
    if (item.id === "down") throw new Error("нет связи");
    return {
      search: async () => ({
        hits: [{ kind: "room", roomId: "r1", messageId: "m1", title: "Смена", snippet: "срок", updatedAt: 1 }],
      }),
    } as never;
  });
  const hits = await searchServers([server("down"), server("up")], "срок", () => []);
  expect(hits.map((hit) => hit.placeId)).toEqual(["up"]);
});
