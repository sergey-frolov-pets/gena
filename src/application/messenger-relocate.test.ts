import { afterEach, describe, expect, it } from "vitest";
import { relocateRoom } from "./messenger-relocate";
import { createProject } from "@/lib/project/projects";
import { closeDb, getSession, listMessages, listRooms, listSessions, putMessage, putMembership, putRoom, putSession } from "@/storage/db";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";

const DB_NAME = "gena";

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

async function seedChat(id: string, title: string): Promise<void> {
  const now = Date.now();
  await putSession({
    id,
    agentId: "agent-1",
    title,
    createdAt: now,
    updatedAt: now,
    messageCount: 1,
  });
  await putMessage({
    id: `${id}-msg`,
    sessionId: id,
    role: "user",
    content: "Смета на неделю готова",
    createdAt: now,
  });
}

describe("relocateRoom", () => {
  it("перенос чата в проект убирает его из списка без проекта", async () => {
    await seedChat("sess-move", "Смета");
    const project = await createProject("Склад");
    await relocateRoom("move", { kind: "session", id: "sess-move" }, { placeId: "local", projectId: project.id });
    const session = await getSession("sess-move");
    expect(session?.projectId).toBe(project.id);
    expect(session?.title).toBe("Смета");
    const messages = await listMessages("sess-move");
    expect(messages.map((item) => item.content)).toEqual(["Смета на неделю готова"]);
  });

  it("копия чата оставляет исходную строку и те же сообщения под тем же названием", async () => {
    await seedChat("sess-copy", "Смета");
    await relocateRoom("copy", { kind: "session", id: "sess-copy" }, { placeId: "local", projectId: null });
    const sessions = await listSessions();
    const copies = sessions.filter((item) => item.title === "Смета");
    expect(copies).toHaveLength(2);
    expect(await getSession("sess-copy")).toBeTruthy();
    const copy = copies.find((item) => item.id !== "sess-copy");
    expect(copy).toBeTruthy();
    const messages = await listMessages(copy!.id);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toBe("Смета на неделю готова");
    expect(messages[0]?.id).not.toBe("sess-copy-msg");
  });

  it("копия канала остаётся каналом и сохраняет кого можно звать", async () => {
    const now = Date.now();
    await putSession({
      id: "sess-channel",
      agentId: "agent-1",
      title: "Редакция",
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    });
    await putRoom({
      id: "channel-src",
      placeId: "local",
      kind: "channel",
      title: "Редакция",
      sessionId: "sess-channel",
      engage: [{ memberId: "agent-1" }, { memberId: "agent-2" }],
      createdAt: now,
      updatedAt: now,
    });
    await putMembership({
      id: "mem-src",
      scope: "channel",
      scopeId: "channel-src",
      memberId: LOCAL_PERSON_ID,
      memberKind: "person",
      status: "owner",
      canAddOwnModel: true,
      name: "Вы",
    });
    await relocateRoom("copy", { kind: "channel", id: "channel-src" }, { placeId: "local", projectId: null });
    const rooms = await listRooms();
    const channels = rooms.filter((room) => room.kind === "channel" && room.title === "Редакция");
    expect(channels).toHaveLength(2);
    const copy = channels.find((room) => room.id !== "channel-src");
    expect(copy?.engage?.map((item) => item.memberId)).toEqual(["agent-1", "agent-2"]);
    expect(copy?.sessionId).toBeTruthy();
    expect(copy?.sessionId).not.toBe("sess-channel");
  });

  it("серверный канал нельзя отправить на другое место", async () => {
    await expect(
      relocateRoom(
        "move",
        { kind: "server", id: "room-1", placeId: "srv1" },
        { placeId: "local", projectId: null },
      ),
    ).rejects.toThrow("сюда перенести нельзя");
  });
});
