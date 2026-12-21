import { afterEach, describe, expect, it } from "vitest";
import {
  closeDb,
  listMemberships,
  listRoomsByPlace,
  listSubscriptions,
  putMembership,
  putRoom,
  putSubscription,
} from "./db";

const DB_NAME = "gena";

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("хранение комнат, состава и подписок", () => {
  it("комната, состав и ручной остаток читаются после записи", async () => {
    await putRoom({
      id: "channel-1",
      placeId: "local",
      kind: "channel",
      title: "Команда",
      pinned: true,
      engage: [{ memberId: "agent-1", limitTokens: 500 }],
      createdAt: 1,
      updatedAt: 2,
    });
    await putMembership({
      id: "m1",
      scope: "channel",
      scopeId: "channel-1",
      memberId: "person-1",
      memberKind: "person",
      status: "owner",
      canAddOwnModel: true,
    });
    await putSubscription({
      id: "vps-1",
      kind: "vps",
      title: "VPS",
      unit: "money",
      baselineRemaining: 8,
      baselineAt: 1,
      updatedAt: 1,
    });

    const rooms = await listRoomsByPlace("local");
    expect(rooms).toHaveLength(1);
    expect(rooms[0]?.engage?.[0]?.memberId).toBe("agent-1");

    const members = await listMemberships("channel", "channel-1");
    expect(members).toEqual([
      {
        id: "m1",
        scope: "channel",
        scopeId: "channel-1",
        memberId: "person-1",
        memberKind: "person",
        status: "owner",
        canAddOwnModel: true,
      },
    ]);

    const subscriptions = await listSubscriptions();
    expect(subscriptions[0]?.baselineRemaining).toBe(8);
  });
});
