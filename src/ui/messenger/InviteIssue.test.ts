// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { closeDb, getInvite } from "@/storage/db";
import { inviteIdFromCode } from "@/domain/messenger/invite";
import InviteIssue from "./InviteIssue.vue";

const DB_NAME = "gena";

afterEach(async () => {
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("InviteIssue", () => {
  it("выпускает код человека и показывает QR без ключа", async () => {
    const wrapper = mount(InviteIssue, {
      props: {
        actor: { memberKind: "person", status: "owner", canAddOwnModel: true },
        placeId: "local",
        channels: [],
        chats: [],
        projects: [],
        agents: [],
      },
    });
    await wrapper.get("input[type='text']").setValue("Анна");
    await wrapper.get(".invite-issue__form").trigger("submit");
    await flushPromises();
    await expect.poll(() => wrapper.find(".invite-issue__code").exists()).toBe(true);
    const code = wrapper.get(".invite-issue__code").text();
    expect(code.startsWith("gena-invite:")).toBe(true);
    expect(wrapper.find(".invite-issue__qr").exists()).toBe(true);
    expect(wrapper.text()).not.toContain("enc:");
    const id = inviteIdFromCode(code);
    expect(id).toBeTruthy();
    const saved = await getInvite(id!);
    expect(saved?.personName).toBe("Анна");
    expect(saved?.contact?.sealedKey).toBeUndefined();
  });
});
