// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agents, appendMessage, loadSessions, sessions, sessionsLoaded, setActiveProject } from "@/lib/app/store";
import { closeDb, getSession, listAllMessages, listRooms, putAgent, putInvite, putMessage, putProject, putRoom, putServer, putSession } from "@/storage/db";
import { inviteCode } from "@/domain/messenger/invite";
import type { Agent } from "@/storage/types";
import { publishBusySessions } from "@/lib/chat/busy-sessions";
import MessengerShell from "./MessengerShell.vue";
import { makeServer, makeSession } from "./test-kit";

vi.mock("@/storage/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/storage/db")>();
  return { ...real, listAllMessages: vi.fn(real.listAllMessages) };
});

const DB_NAME = "gena";
const mounted: VueWrapper[] = [];

function mountShell(slots?: { chat: string | ((props: { roomOpen: boolean }) => unknown) }): VueWrapper {
  const wrapper = mount(MessengerShell, {
    ...(slots ? { slots } : {}),
    global: { directives: { tip: {} } },
  });
  mounted.push(wrapper);
  return wrapper;
}

async function openSearch(wrapper: VueWrapper): Promise<void> {
  if (!wrapper.find("input[type=search]").exists()) {
    await wrapper.get("[data-list=search]").trigger("click");
  }
}

async function openFilter(wrapper: VueWrapper): Promise<void> {
  if (!wrapper.find(".list-filter").exists()) {
    await wrapper.get("[data-list=filter]").trigger("click");
  }
}

async function chooseFilterPlace(wrapper: VueWrapper, placeId = "local"): Promise<void> {
  await openFilter(wrapper);
  if (!wrapper.find("[data-filter=place]").exists()) await wrapper.get("[data-list=more]").trigger("click");
  await wrapper.get("[data-filter=place]").setValue(placeId);
  await flushPromises();
}

async function chooseFilterProject(wrapper: VueWrapper, projectId: string): Promise<void> {
  await openFilter(wrapper);
  await expect.poll(() => wrapper.get("[data-filter=project]").text().includes("All")).toBe(true);
  await wrapper.get("[data-filter=project]").setValue(projectId);
  await flushPromises();
}

async function submitNamedForm(wrapper: VueWrapper, label: string): Promise<void> {
  const form = wrapper.findAll("form.messenger__form").find((item) => item.text().includes(label));
  expect(form).toBeTruthy();
  await form!.trigger("submit");
}

function agent(): Agent {
  return {
    id: "agent-1",
    name: "Helper",
    address: "http://127.0.0.1:9",
    sealedKey: "",
    settings: { contextSize: 8, callLimit: 0, llmModel: "" },
    createdAt: 1,
    updatedAt: 1,
  };
}

afterEach(async () => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  sessions.value = [];
  agents.value = [];
  sessionsLoaded.value = false;
  publishBusySessions([]);
  localStorage.removeItem("gena.chat.read");
  setActiveProject(null);
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("MessengerShell", () => {
  it("на старте показывает последние без постоянных мест и проектов", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".messenger__path").exists()).toBe(false);
    expect(wrapper.find(".messenger__crumbs").exists()).toBe(false);
    expect(wrapper.find(".messenger__back").exists()).toBe(false);
    expect(wrapper.get(".messenger__list").text()).not.toContain("Places");
    expect(wrapper.get(".messenger__list").text()).not.toContain("Projects");
    expect(wrapper.text()).toContain("Recent chats");
    expect(wrapper.text()).not.toContain("Home");
    expect(wrapper.find("input[type=search]").exists()).toBe(false);
    expect(wrapper.get("[data-list=search]").attributes("aria-label")).toBe("Search");
    await openSearch(wrapper);
    expect(wrapper.get("input[type=search]").attributes("aria-label")).toBe("Search titles and messages");
    expect(wrapper.get("input[type=search]").attributes("placeholder")).toBeUndefined();
    expect(wrapper.find("[data-list=create]").exists()).toBe(true);
    expect(wrapper.find("[data-list=filter]").exists()).toBe(true);
    expect(wrapper.find("[data-list=group]").exists()).toBe(false);
    expect(wrapper.find("[data-list=unanswered]").exists()).toBe(false);
    expect(wrapper.find("[data-list=select]").exists()).toBe(false);
    expect(wrapper.find("[data-list=reset]").exists()).toBe(false);
  });

  it("недавний чат виден без списка мест", async () => {
    sessions.value = [
      {
        id: "sess-recent",
        agentId: "agent-1",
        title: "Вклад",
        createdAt: 1,
        updatedAt: 2,
        messageCount: 1,
      },
    ];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await wrapper.vm.$nextTick();
    const text = wrapper.get(".messenger__list").text();
    expect(text).not.toContain("Places");
    expect(text.indexOf("Recent chats")).toBeLessThan(text.indexOf("Вклад"));
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Вклад"))).toBe(true);
  });

  it("фильтр места оставляет список на последних и показывает проекты", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await wrapper.vm.$nextTick();
    await chooseFilterPlace(wrapper);
    expect(wrapper.find(".messenger__path").exists()).toBe(true);
    expect(wrapper.get(".messenger__path").text()).not.toBe("Recent");
    expect(wrapper.get(".list-filter").text()).toContain("This device");
    expect(wrapper.get(".list-filter").text()).toContain("All");
    expect(wrapper.get(".list-filter").text()).toContain("No project");
    await wrapper.get("[data-filter=place]").setValue("");
    expect(wrapper.find(".messenger__crumbs").exists()).toBe(false);
  });

  it("быстрый вопрос не показывает вкладки проекта", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await chooseFilterPlace(wrapper);
    const contact = wrapper.findAll(".messenger__row").find((row) => row.text().includes("Helper"));
    expect(contact).toBeTruthy();
    await contact!.trigger("click");
    await submitNamedForm(wrapper, "Create chat");
    expect(wrapper.find(".messenger__tabs").exists()).toBe(false);
    expect(wrapper.get(".messenger").attributes("data-room")).toBe("quick");
    expect(wrapper.text()).toContain("feed");
  });

  it("проект в фильтре открывает настройки", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    await putProject({
      id: "proj-mark",
      name: "Сад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
      color: "#2f9e6e",
    });
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await openFilter(wrapper);
    await expect.poll(() => wrapper.get("[data-filter=project]").text()).toContain("Сад");
    await chooseFilterProject(wrapper, "proj-mark");
    expect(wrapper.get(".list-filter").text()).toContain("Сад");
    const edit = wrapper.get(".messenger__project-edit");
    expect(edit.attributes("aria-label")).toBe("Edit project");
    await edit.trigger("click");
    await flushPromises();
    expect(wrapper.get(".messenger__path").text()).toContain("Сад");
    expect(wrapper.find("[data-list=search]").exists()).toBe(false);
  });

  it("проект открывает вкладки чата, артефактов и файлов", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    await putProject({
      id: "proj-1",
      name: "Сад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await openFilter(wrapper);
    await expect.poll(() => wrapper.get("[data-filter=project]").text()).toContain("Сад");
    await chooseFilterProject(wrapper, "proj-1");
    await wrapper.get(".messenger__project-edit").trigger("click");
    await flushPromises();
    const tabs = wrapper.get(".messenger__tabs").text();
    expect(tabs).toContain("Chat");
    expect(tabs).toContain("Artifacts");
    expect(tabs).toContain("Files");
    const files = wrapper.findAll(".messenger__tab").find((tab) => tab.text() === "Files");
    await files!.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("This project has no files yet.");
  });

  it("после возврата в место показывает проект, созданный в базе", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await chooseFilterPlace(wrapper);
    const contact = wrapper.findAll(".messenger__row").find((row) => row.text().includes("Helper"));
    await contact!.trigger("click");
    await submitNamedForm(wrapper, "Create chat");
    expect(wrapper.find("[data-list=search]").exists()).toBe(false);
    await putProject({
      id: "proj-garden",
      name: "Garden",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    await wrapper.get(".messenger__back").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-list=search]").exists()).toBe(true);
    await openFilter(wrapper);
    expect(wrapper.get(".list-filter").text()).toContain("Garden");
  });

  it("черновик, которому назначили проект, показывает вкладки проекта", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await chooseFilterPlace(wrapper);
    const contact = wrapper.findAll(".messenger__row").find((row) => row.text().includes("Helper"));
    await contact!.trigger("click");
    await submitNamedForm(wrapper, "Create chat");
    expect(wrapper.find(".messenger__tabs").exists()).toBe(false);
    await putProject({
      id: "proj-draft",
      name: "Orchard",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    setActiveProject("proj-draft");
    await expect.poll(() => wrapper.find(".messenger__tabs").exists()).toBe(true);
    expect(wrapper.get(".messenger__tabs").text()).toContain("Artifacts");
    expect(wrapper.get(".messenger__path").text()).toContain("Orchard");
  });

  it("локальный канал открывается без вкладок проекта", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const create = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New channel");
    await create!.trigger("click");
    await wrapper.get(".messenger__form input[type='text']").setValue("Crew");
    const agentPick = wrapper.findAll(".messenger__check").find((row) => row.text().includes("Helper"));
    await agentPick!.get("input").setValue(true);
    await wrapper.get(".messenger__form").trigger("submit");
    await expect.poll(() => wrapper.attributes("data-room")).toBe("channel");
    expect(wrapper.get(".messenger__path").text()).toContain("Crew");
    expect(wrapper.find(".messenger__tabs").exists()).toBe(false);
    expect(wrapper.findAll(".messenger-row").filter((row) => row.text().includes("Crew"))).toHaveLength(1);
    await wrapper.get(".messenger__roster").trigger("click");
    await wrapper.get(".roster__add input").setValue("Anna");
    await wrapper.get(".roster__add").trigger("submit");
    await expect.poll(() => wrapper.text()).toContain("Anna");
    await wrapper.get(".roster__person").trigger("click");
    await expect.poll(() => wrapper.text()).toContain("There is no conversation until this person joins the server.");
    expect(wrapper.get(".messenger__chat").attributes("style")).toContain("display: none");
  });

  it("приглашение модели показывает карточку и добавляет контакт", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [];
    await putInvite({
      id: "inv-helper",
      kind: "model",
      targetId: "draft",
      createdBy: "person:local",
      placeId: "local",
      code: inviteCode("inv-helper"),
      contact: {
        name: "Invited",
        address: "http://127.0.0.1:9",
        protocol: "openai",
        sealedKey: "enc:v1:secret",
      },
    });
    const wrapper = mountShell();
    await flushPromises();
    await chooseFilterPlace(wrapper);
    const open = wrapper.findAll("button").find((row) => row.text() === "Accept invite");
    await open!.trigger("click");
    await wrapper.get(".invite input").setValue(inviteCode("inv-helper"));
    await wrapper.get(".invite__form").trigger("submit");
    await expect.poll(() => wrapper.find(".invite__card").exists()).toBe(true);
    expect(wrapper.get(".invite__card").text()).toContain("Invited");
    expect(wrapper.get(".invite__card").text()).toContain("Present, hidden");
    expect(wrapper.text()).not.toContain("enc:v1:secret");
    const accept = wrapper.findAll(".invite__card button").find((button) => button.text() === "Accept");
    await accept!.trigger("click");
    await expect.poll(() => wrapper.find(".invite").exists()).toBe(false);
    expect(wrapper.text()).toContain("Invited");
  });

  it("поиск открывает диалог с найденной фразой внутри места", async () => {
    const session = {
      id: "sess-search",
      agentId: "agent-1",
      title: "Вклад",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
    };
    await putSession(session);
    await putMessage({
      id: "msg-search",
      sessionId: session.id,
      role: "user",
      content: "срок вклада заканчивается в марте",
      createdAt: 2,
    });
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await openSearch(wrapper);
    await wrapper.get("input[type=search]").setValue("вклада");
    await flushPromises();
    const hit = wrapper.findAll(".messenger__row").find((row) => row.text().includes("вклада"));
    expect(hit).toBeTruthy();
    await hit!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".messenger__path").text()).toBe("Вклад");
    expect(wrapper.get(".messenger__caption").text()).not.toContain("This device");
  });

  it("меню строки удаляет чат после подтверждения", async () => {
    const session = {
      id: "sess-del",
      agentId: "agent-1",
      title: "Лишний",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    await putSession(session);
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Лишний"));
    expect(row).toBeTruthy();
    await row!.get(".messenger-row__more").trigger("click");
    const remove = row!.findAll("button").find((button) => button.text() === "Delete");
    await remove!.trigger("click");
    const confirm = wrapper.findAll(".confirm-modal button").find((button) => button.text() === "Delete");
    await confirm!.trigger("click");
    await expect.poll(() => wrapper.text().includes("Лишний")).toBe(false);
  });

  it("состав чата добавляет и убирает агента", async () => {
    const session = {
      id: "sess-engage",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    await putSession(session);
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent(), { ...agent(), id: "agent-2", name: "Writer" }];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Смета"));
    await row!.get(".messenger-row__main").trigger("click");
    await flushPromises();
    await wrapper.get(".messenger__roster").trigger("click");
    await flushPromises();
    const boxes = wrapper.findAll(".roster__engage input");
    expect(boxes).toHaveLength(2);
    const writer = wrapper.findAll(".roster__row").find((item) => item.text().includes("Writer"));
    expect((writer!.get("input").element as HTMLInputElement).checked).toBe(false);
    await writer!.get("input").setValue(true);
    await flushPromises();
    await expect.poll(async () => (await listRooms()).find((room) => room.sessionId === session.id)?.engage?.map((item) => item.memberId)).toEqual([
      "agent-1",
      "agent-2",
    ]);
    const helper = wrapper.findAll(".roster__row").find((item) => item.text().includes("Helper"));
    await helper!.get("input").setValue(false);
    await flushPromises();
    await expect.poll(async () => (await listRooms()).find((room) => room.sessionId === session.id)?.engage?.map((item) => item.memberId)).toEqual([
      "agent-2",
    ]);
  });

  it("место и проект отфильтровывают чаты ниже", async () => {
    const plain = {
      id: "sess-plain",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    const projectChat = {
      id: "sess-project",
      agentId: "agent-1",
      title: "Поставка",
      projectId: "proj-sklad",
      createdAt: 1,
      updatedAt: 3,
      messageCount: 0,
    };
    await putSession(plain);
    await putSession(projectChat);
    await putProject({
      id: "proj-sklad",
      name: "Склад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: ["sess-project"],
    });
    sessions.value = [plain, projectChat];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.findAll(".messenger-row").some((row) => row.text().includes("Поставка"))).toBe(true);
    expect(wrapper.get(".messenger__list").text()).not.toContain("Склад");
    expect(wrapper.text()).toContain("Смета");
    expect(wrapper.text()).toContain("Поставка");
    await openFilter(wrapper);
    await expect.poll(() => wrapper.get("[data-filter=project]").text()).toContain("Склад");
    await chooseFilterProject(wrapper, "none");
    expect(wrapper.text()).toContain("Смета");
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Поставка"))).toBe(false);
    await chooseFilterProject(wrapper, "proj-sklad");
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Поставка"))).toBe(true);
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Смета"))).toBe(false);
  });

  it("канал в проекте фильтруется вместе с чатами и остаётся каналом", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    await putProject({
      id: "proj-sklad",
      name: "Склад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const create = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New channel");
    await create!.trigger("click");
    await wrapper.get(".messenger__form input[type='text']").setValue("Бригада");
    await expect.poll(() => wrapper.get(".messenger__form").text()).toContain("Склад");
    const projectSelect = wrapper.get(".messenger__form").findAll("select").find((item) => item.text().includes("Склад"));
    await projectSelect!.setValue("proj-sklad");
    const agentPick = wrapper.findAll(".messenger__check").find((row) => row.text().includes("Helper"));
    await agentPick!.get("input").setValue(true);
    await wrapper.get(".messenger__form").trigger("submit");
    await expect.poll(() => wrapper.attributes("data-room")).toBe("channel");
    expect(wrapper.get(".messenger__path").text()).toContain("Бригада");
    expect(wrapper.find(".messenger__tabs").exists()).toBe(false);
    const rooms = await listRooms();
    const channel = rooms.find((room) => room.title === "Бригада");
    expect(channel?.kind).toBe("channel");
    expect(channel?.projectId).toBe("proj-sklad");

    await wrapper.get(".messenger__back").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-list=search]").exists()).toBe(true);
    await chooseFilterProject(wrapper, "proj-sklad");
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Бригада"))).toBe(true);
    await chooseFilterProject(wrapper, "none");
    expect(wrapper.findAll(".messenger-row").some((row) => row.text().includes("Бригада"))).toBe(false);
  });

  it("чат и канал в списке начинаются с разных значков", async () => {
    const session = {
      id: "sess-mark",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    await putSession(session);
    await putRoom({
      id: "room-mark",
      placeId: "local",
      kind: "channel",
      title: "Редакция",
      createdAt: 1,
      updatedAt: 3,
    });
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.findAll(".messenger-row").some((row) => row.text().includes("Редакция"))).toBe(true);
    const chat = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Смета"));
    const channel = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Редакция"));
    expect(chat).toBeTruthy();
    expect(channel).toBeTruthy();
    expect(chat!.get(".messenger-row__mark").text()).toBe("💬");
    expect(channel!.get(".messenger-row__mark").text()).toBe("📢");
    expect(chat!.get(".messenger-row__title").text()).toBe("Смета");
    expect(channel!.get(".messenger-row__title").text()).toBe("Редакция");
    expect(chat!.text()).not.toContain("Chat ·");
    expect(channel!.text()).not.toContain("Channel ·");
    expect(chat!.find(".messenger-row__meta").exists()).toBe(false);
    expect(chat!.get(".messenger-row__detail").text()).toBe("Helper");
    expect(channel!.get(".messenger-row__detail").text()).toBe("This device");
    expect(chat!.find(".messenger-row__project").exists()).toBe(false);
  });

  it("кружок проекта стоит после значка, значок мигает пока чат отвечает", async () => {
    const session = {
      id: "sess-project-dot",
      agentId: "agent-1",
      title: "Закупка",
      projectId: "proj-sklad",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    await putSession(session);
    await putProject({
      id: "proj-sklad",
      name: "Склад",
      color: "#2f9e6e",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: ["sess-project-dot"],
    });
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    publishBusySessions(["sess-project-dot"]);
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.findAll(".messenger-row").some((row) => row.text().includes("Закупка"))).toBe(true);
    await expect.poll(() => wrapper.find(".messenger-row__project").exists()).toBe(true);
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Закупка"));
    expect(row!.get(".messenger-row__title").element.firstElementChild?.classList.contains("messenger-row__project")).toBe(true);
    expect(row!.get(".messenger-row__project").attributes("style")).toContain("rgb(47, 158, 110)");
    expect(row!.get(".messenger-row__mark").classes()).toContain("is-busy");
  });

  it("вторая строка показывает, кого можно звать", async () => {
    const session = {
      id: "sess-detail",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
    };
    await putSession(session);
    await putMessage({
      id: "msg-detail",
      sessionId: session.id,
      role: "user",
      content: "Смета на неделю готова",
      createdAt: 2,
    });
    await putRoom({
      id: "room-detail",
      placeId: "local",
      kind: "channel",
      title: "Редакция",
      sessionId: "sess-channel-detail",
      engage: [{ memberId: "agent-1" }, { memberId: "agent-2" }],
      createdAt: 1,
      updatedAt: 3,
    });
    await putSession({
      id: "sess-channel-detail",
      agentId: "agent-1",
      title: "Редакция",
      createdAt: 1,
      updatedAt: 3,
      messageCount: 0,
    });
    sessions.value = [
      session,
      {
        id: "sess-channel-detail",
        agentId: "agent-1",
        title: "Редакция",
        createdAt: 1,
        updatedAt: 3,
        messageCount: 0,
      },
    ];
    sessionsLoaded.value = true;
    agents.value = [agent(), { ...agent(), id: "agent-2", name: "Writer" }];
    const wrapper = mountShell();
    await flushPromises();
    await expect
      .poll(() =>
        wrapper
          .findAll(".messenger-row")
          .find((row) => row.text().includes("Редакция"))
          ?.get(".messenger-row__detail")
          .text(),
      )
      .toBe("Helper, Writer");
    const chat = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Смета"));
    const channel = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Редакция"));
    expect(chat!.get(".messenger-row__detail").text()).toBe("Helper");
    expect(channel!.get(".messenger-row__mark").text()).toBe("📢");
    expect(chat!.text()).not.toContain("Смета на неделю готова");
  });

  it("на широком экране панель сворачивается и выбор запоминается", async () => {
    localStorage.removeItem("gena-messenger-list-collapsed");
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await flushPromises();
    const fold = wrapper.get(".messenger__fold-list");
    expect(fold.attributes("aria-label")).toBe("Collapse panel");
    expect(wrapper.find("[data-list=search]").exists()).toBe(true);
    await fold.trigger("click");
    expect(wrapper.get(".messenger__list").classes()).toContain("messenger__list--collapsed");
    expect(wrapper.get(".messenger__list-body").attributes("style") ?? "").toContain("display: none");
    expect(wrapper.get(".messenger__fold-list").attributes("aria-label")).toBe("Show panel");
    expect(localStorage.getItem("gena-messenger-list-collapsed")).toBe("1");
    await wrapper.get(".messenger__fold-list").trigger("click");
    expect(wrapper.find("[data-list=search]").exists()).toBe(true);
    expect(localStorage.getItem("gena-messenger-list-collapsed")).toBe("0");
  });

  it("меню строки открывает перенос: место, затем проект", async () => {
    const session = {
      id: "sess-move-ui",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    };
    await putSession(session);
    await putProject({
      id: "proj-sklad",
      name: "Склад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.findAll(".messenger-row").some((row) => row.text().includes("Смета"))).toBe(true);
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Смета"));
    await row!.get(".messenger-row__more").trigger("click");
    const menu = row!.get(".messenger-row__actions").text();
    expect(menu).toContain("Move");
    expect(menu).toContain("Copy");
    const shown: string[] = [];
    const scroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
      shown.push(this.className);
    };
    const move = row!.findAll("[role=menuitem]").find((item) => item.text() === "Move");
    await move!.trigger("click");
    await flushPromises();
    HTMLElement.prototype.scrollIntoView = scroll;
    expect(shown.some((name) => name.includes("messenger__relocate"))).toBe(true);
    expect(wrapper.get(".messenger__relocate").text()).toContain("Move “Смета”");
    expect(wrapper.get(".messenger__relocate").text()).toContain("This device");
    expect(wrapper.get(".messenger__relocate").text()).toContain("No project");
    await expect.poll(() => wrapper.get(".messenger__relocate").text().includes("Склад")).toBe(true);
    const project = wrapper.get(".messenger__relocate").findAll("button").find((item) => item.text() === "Склад");
    await project!.trigger("click");
    await wrapper.get(".messenger__relocate").trigger("submit");
    await flushPromises();
    await expect.poll(() => wrapper.find(".messenger__relocate").exists()).toBe(false);
    expect((await getSession("sess-move-ui"))?.projectId).toBe("proj-sklad");
  });

  it("состав показывает вас и модель места", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [{ ...agent(), protocol: "openai" }];
    const wrapper = mountShell();
    await flushPromises();
    await chooseFilterPlace(wrapper);
    await wrapper.get(".messenger__roster").trigger("click");
    expect(wrapper.text()).toContain("You");
    expect(wrapper.text()).toContain("Owner");
    expect(wrapper.text()).toContain("Helper");
  });

  it("форма нового чата выбирает место и проект", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    await putProject({
      id: "proj-sklad",
      name: "Склад",
      createdAt: 1,
      updatedAt: 1,
      sessionIds: [],
    });
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const create = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New chat");
    await create!.trigger("click");
    const form = wrapper.get(".messenger__form");
    expect(form.text()).not.toContain("Places");
    expect(form.text()).not.toContain("semi-automatic");
    await form.get("input[type=checkbox]").setValue(true);
    expect(form.text()).toContain("semi-automatic");
    expect(form.text()).toContain("Project");
    await expect.poll(() => wrapper.get(".messenger__form").text()).toContain("Склад");
  });

  it("возврат к списку не снимает открытый чат", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({ chat: `<div class="chat-slot">feed</div>` });
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const create = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New chat");
    await create!.trigger("click");
    await submitNamedForm(wrapper, "Create chat");
    expect(wrapper.find(".chat-slot").exists()).toBe(true);
    await wrapper.get(".messenger__back").trigger("click");
    await flushPromises();
    expect(wrapper.find("[data-list=search]").exists()).toBe(true);
    expect(wrapper.find(".chat-slot").exists()).toBe(true);
    expect(wrapper.get(".messenger__main").attributes("style") ?? "").toContain("display: none");
  });

  it("возврат к списку снимает признак открытой комнаты, чат при этом остаётся", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell({
      chat: ({ roomOpen }: { roomOpen: boolean }) => roomOpen ? "room-open" : "room-closed",
    });
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const create = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New chat");
    await create!.trigger("click");
    await submitNamedForm(wrapper, "Create chat");
    expect(wrapper.text()).toContain("room-open");
    await wrapper.get(".messenger__back").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("room-closed");
    expect(wrapper.text()).not.toContain("room-open");
  });

  it("чат без ответа модели помечен, открытый ответ пометки не получает", async () => {
    const unanswered = {
      id: "sess-no-reply",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
    };
    const answered = {
      id: "sess-read",
      agentId: "agent-1",
      title: "Отчёт",
      createdAt: 1,
      updatedAt: 3,
      messageCount: 2,
    };
    await putSession(unanswered);
    await putSession(answered);
    await putMessage({
      id: "msg-no-reply",
      sessionId: unanswered.id,
      role: "user",
      content: "посчитай",
      createdAt: 2,
    });
    await putMessage({
      id: "msg-read-user",
      sessionId: answered.id,
      role: "user",
      content: "итог",
      createdAt: 2,
    });
    await putMessage({
      id: "msg-read-answer",
      sessionId: answered.id,
      role: "assistant",
      content: "готово",
      createdAt: 3,
    });
    sessions.value = [unanswered, answered];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.text()).toContain("No reply");
    const openRow = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Смета"));
    const readRow = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Отчёт"));
    expect(openRow!.get(".messenger-row__status").text()).toBe("· No reply");
    expect(openRow!.classes()).toContain("is-unanswered");
    expect(readRow!.find(".messenger-row__status").exists()).toBe(false);
    expect(readRow!.classes()).not.toContain("is-unanswered");
  });

  it("ответ, пришедший после ухода из чата, помечен как новый", async () => {
    const session = {
      id: "sess-unread",
      agentId: "agent-1",
      title: "Закупка",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
    };
    await putSession(session);
    await putMessage({
      id: "msg-unread-user",
      sessionId: session.id,
      role: "user",
      content: "цена",
      createdAt: 2,
    });
    localStorage.setItem("gena.chat.read", JSON.stringify({ "sess-unread": 2 }));
    await putMessage({
      id: "msg-unread-answer",
      sessionId: session.id,
      role: "assistant",
      content: "сто",
      createdAt: 4,
    });
    sessions.value = [{ ...session, updatedAt: 4, messageCount: 2 }];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.text()).toContain("New reply");
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Закупка"));
    expect(row!.get(".messenger-row__status").text()).toBe("· New reply");
    expect(row!.classes()).toContain("is-unread");
  });

  it("кнопки хедера оставляют чаты без ответа и с новым ответом", async () => {
    const unanswered = {
      id: "sess-filter-gap",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
    };
    const unread = {
      id: "sess-filter-new",
      agentId: "agent-1",
      title: "Закупка",
      createdAt: 1,
      updatedAt: 4,
      messageCount: 2,
    };
    const plain = {
      id: "sess-filter-plain",
      agentId: "agent-1",
      title: "Отчёт",
      createdAt: 1,
      updatedAt: 6,
      messageCount: 2,
    };
    await putSession(unanswered);
    await putSession(unread);
    await putSession(plain);
    await putMessage({
      id: "msg-filter-gap",
      sessionId: unanswered.id,
      role: "user",
      content: "посчитай",
      createdAt: 2,
    });
    await putMessage({
      id: "msg-filter-new-user",
      sessionId: unread.id,
      role: "user",
      content: "цена",
      createdAt: 3,
    });
    await putMessage({
      id: "msg-filter-new-answer",
      sessionId: unread.id,
      role: "assistant",
      content: "сто",
      createdAt: 4,
    });
    await putMessage({
      id: "msg-filter-plain-user",
      sessionId: plain.id,
      role: "user",
      content: "итог",
      createdAt: 5,
    });
    await putMessage({
      id: "msg-filter-plain-answer",
      sessionId: plain.id,
      role: "assistant",
      content: "готово",
      createdAt: 6,
    });
    localStorage.setItem(
      "gena.chat.read",
      JSON.stringify({
        "sess-filter-gap": 2,
        "sess-filter-new": 3,
        "sess-filter-plain": 6,
      }),
    );
    sessions.value = [unanswered, unread, plain];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await expect.poll(() => wrapper.text()).toContain("New reply");
    const gapRow = wrapper.findAll(".messenger-row").find((row) => row.text().includes("Смета"));
    expect(gapRow!.classes()).toContain("is-unanswered");

    await openFilter(wrapper);
    await wrapper.get("[data-list=unanswered]").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Смета");
    expect(wrapper.text()).not.toContain("Закупка");
    expect(wrapper.text()).not.toContain("Отчёт");

    await wrapper.get("[data-list=unanswered]").trigger("click");
    await wrapper.get("[data-list=unread]").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Закупка");
    expect(wrapper.text()).not.toContain("Смета");
    expect(wrapper.text()).not.toContain("Отчёт");

    await wrapper.get("[data-list=unanswered]").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Смета");
    expect(wrapper.text()).toContain("Закупка");
    expect(wrapper.text()).not.toContain("Отчёт");

    await wrapper.get("[data-list=reset]").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Отчёт");
  });

  it("панель действий появляется под поиском после выбора чата", async () => {
    await putAgent(agent());
    await putSession({
      id: "sess-pick",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 0,
    });
    sessions.value = [
      {
        id: "sess-pick",
        agentId: "agent-1",
        title: "Смета",
        createdAt: 1,
        updatedAt: 2,
        messageCount: 0,
      },
    ];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await flushPromises();
    expect(wrapper.find(".list-select").exists()).toBe(false);
    HTMLElement.prototype.scrollIntoView = () => {};
    await wrapper.get(".messenger-row__more").trigger("click");
    const select = wrapper.findAll("[role=menuitem]").find((item) => item.text() === "Select");
    await select!.trigger("click");
    await flushPromises();
    const panel = wrapper.get(".list-tools .list-select");
    expect(panel.text()).toContain("1 selected");
    expect(panel.find("[data-select=pin]").exists()).toBe(true);
    expect(panel.find("[data-select=move]").exists()).toBe(true);
    expect(panel.find("[data-select=copy]").exists()).toBe(true);
    expect(panel.find("[data-select=delete]").exists()).toBe(true);
    expect(wrapper.find(".messenger__list-body .list-select").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Delete selected");

    await panel.get("[data-select=pin]").trigger("click");
    await flushPromises();
    expect((await getSession("sess-pick"))?.pinned).toBe(true);
    expect(wrapper.get("[data-select=pin]").attributes("aria-label")).toBe("Unpin");

    await wrapper.get("[data-select=move]").trigger("click");
    await flushPromises();
    expect(wrapper.get(".messenger__relocate").text()).toContain("Move “Смета”");
  });

  it("поиск раскрывается значком и сворачивается кликом снаружи", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await flushPromises();
    expect(wrapper.find("input[type=search]").exists()).toBe(false);
    await wrapper.get("[data-list=search]").trigger("click");
    await flushPromises();
    expect(wrapper.find("input[type=search]").exists()).toBe(true);
    await wrapper.get("input[type=search]").setValue("смета");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await flushPromises();
    expect(wrapper.find("input[type=search]").exists()).toBe(false);
    expect(wrapper.get("[data-list=search]").classes()).toContain("is-on");
  });

  it("меню создания спрашивает место для нового приглашения", async () => {
    sessions.value = [];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await wrapper.get("[data-list=create]").trigger("click");
    const invite = wrapper.findAll("[role=menuitem]").find((row) => row.text() === "New invite");
    expect(invite).toBeTruthy();
    await invite!.trigger("click");
    await flushPromises();
    expect(wrapper.get("[data-invite=place]").text()).toContain("This device");
  });

  it("группировка по местам ставит заголовок места и оставляет избранное отдельно", async () => {
    const favorite = {
      id: "sess-fav",
      agentId: "agent-1",
      title: "Избранное",
      createdAt: 1,
      updatedAt: 3,
      messageCount: 1,
      pinned: true,
    };
    const session = {
      id: "sess-group",
      agentId: "agent-1",
      title: "Смета",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 3,
    };
    await putSession(favorite);
    await putSession(session);
    sessions.value = [favorite, session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await openFilter(wrapper);
    await wrapper.get("[data-list=group]").setValue("place");
    await flushPromises();
    const labels = wrapper.findAll(".messenger__label").map((item) => item.text());
    expect(labels[0]).toBe("Favorites");
    expect(labels).toContain("This device");
    expect(wrapper.text()).not.toContain("Recent chats");
    const row = wrapper.findAll(".messenger-row").find((item) => item.text().includes("Смета"));
    expect(row!.get(".messenger-row__detail").text()).toBe("Helper");
  });

  it("группа по проектам подписана проектом и местом", async () => {
    const base = { sessionIds: [], createdAt: 1, updatedAt: 1 };
    await putServer(makeServer("srv"));
    await putProject({ ...base, id: "p-local", name: "Дача" });
    await putProject({ ...base, id: "p-remote", name: "Дача", serverId: "srv", remoteId: "r-1" });
    const chats = [
      makeSession("local-chat", { projectId: "p-local", updatedAt: 4 }),
      makeSession("server-chat", { projectId: "p-remote", updatedAt: 3 }),
      makeSession("server-id-chat", { projectId: "r-1", updatedAt: 2 }),
      makeSession("free-chat"),
    ];
    for (const chat of chats) await putSession(chat);
    sessions.value = chats;
    sessionsLoaded.value = true;
    agents.value = [agent()];
    const wrapper = mountShell();
    await flushPromises();
    await openFilter(wrapper);
    await wrapper.get("[data-list=group]").setValue("project");
    await expect
      .poll(() => wrapper.findAll(".messenger__label").map((item) => item.text()))
      .toEqual(["Дача (This device)", "Дача (Сервер srv)", "No project"]);
  });

  it("первый запуск ведёт к подключениям и не показывает поиск и фильтр", async () => {
    agents.value = [];
    sessions.value = [];
    sessionsLoaded.value = true;
    const wrapper = mountShell();
    await expect.poll(() => wrapper.find("[data-list=connect]").exists()).toBe(true);
    expect(wrapper.find("[data-list=search]").exists()).toBe(false);
    expect(wrapper.find("[data-list=filter]").exists()).toBe(false);
    await wrapper.get("[data-list=connect]").trigger("click");
    expect(wrapper.emitted("openConnections")).toHaveLength(1);
  });

  it("выбор чатов заканчивается кнопкой «Готово»", async () => {
    const session = { id: "sess-done", agentId: "agent-1", title: "Смета", createdAt: 1, updatedAt: 2, messageCount: 0 };
    await putSession(session);
    sessions.value = [session];
    sessionsLoaded.value = true;
    agents.value = [agent()];
    HTMLElement.prototype.scrollIntoView = () => {};
    const wrapper = mountShell();
    await flushPromises();
    await wrapper.get(".messenger-row__more").trigger("click");
    await wrapper.findAll("[role=menuitem]").find((item) => item.text() === "Select")!.trigger("click");
    await wrapper.get(".messenger-row__pick input").setValue(false);
    expect(wrapper.get(".list-select").text()).toContain("0 selected");
    expect(wrapper.get("[data-select=delete]").attributes("disabled")).toBeDefined();
    await wrapper.get("[data-select=done]").trigger("click");
    expect(wrapper.find(".list-select").exists()).toBe(false);
    expect(wrapper.find(".messenger-row__pick").exists()).toBe(false);
  });

  it("новые сообщения и поиск не перечитывают всю историю", async () => {
    for (const id of ["sess-a", "sess-b"]) {
      await putSession({ id, agentId: "agent-1", title: id, createdAt: 1, updatedAt: 1, messageCount: 0 });
    }
    await loadSessions();
    vi.mocked(listAllMessages).mockClear();
    const wrapper = mountShell();
    await expect.poll(() => vi.mocked(listAllMessages).mock.calls.length).toBe(1);
    await appendMessage("sess-a", "user", "первый вопрос");
    await appendMessage("sess-b", "user", "урожай яблок");
    await expect.poll(() => wrapper.findAll(".messenger-row.is-unanswered").length).toBe(2);
    await openSearch(wrapper);
    await wrapper.get("input[type=search]").setValue("яблок");
    await expect.poll(() => wrapper.get(".messenger__list").text()).toContain("урожай яблок");
    expect(listAllMessages).toHaveBeenCalledTimes(1);
  });
});
