// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { inviteCode, type Invite } from "@/domain/messenger/invite";
import { closeDb, putInvite } from "@/storage/db";
import InviteAccept from "./InviteAccept.vue";

const DB_NAME = "gena";
const owner = { memberKind: "person" as const, status: "owner" as const, canAddOwnModel: true };
const member = { memberKind: "person" as const, status: "member" as const, canAddOwnModel: false };
const mounted: VueWrapper[] = [];

function placeTitle(placeId: string): string {
  return placeId === "local" ? "This device" : placeId;
}

function mountAccept(actor: typeof owner | typeof member): VueWrapper {
  const wrapper = mount(InviteAccept, {
    props: { actor, placeTitle },
  });
  mounted.push(wrapper);
  return wrapper;
}

async function save(invite: Invite): Promise<void> {
  await putInvite({ ...invite, code: inviteCode(invite.id), placeId: invite.placeId ?? "local" });
}

async function showCode(wrapper: VueWrapper, code: string): Promise<void> {
  await wrapper.get(".invite input").setValue(code);
  await wrapper.get(".invite__form").trigger("submit");
  await flushPromises();
  await expect
    .poll(() => wrapper.find(".invite__card").exists() || wrapper.find(".invite__error").exists())
    .toBe(true);
}

afterEach(async () => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  await closeDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe("InviteAccept", () => {
  it("карточка модели не показывает запечатанный ключ и принимает контакт", async () => {
    await save({
      id: "inv-model",
      kind: "model",
      targetId: "draft",
      createdBy: "person:local",
      placeId: "local",
      contact: {
        name: "Helper",
        address: "http://127.0.0.1:9",
        protocol: "openai",
        sealedKey: "enc:v1:secret",
      },
    });
    const wrapper = mountAccept(owner);
    await showCode(wrapper, inviteCode("inv-model"));
    expect(wrapper.get(".invite__card").text()).toContain("Helper");
    expect(wrapper.get(".invite__card").text()).toContain("This device");
    expect(wrapper.get(".invite__card").text()).toContain("Present, hidden");
    expect(wrapper.text()).not.toContain("enc:v1:secret");
    await wrapper.get(".invite__card button").trigger("click");
    await expect.poll(() => wrapper.emitted("accepted")?.[0]?.[0]).toEqual(expect.any(String));
  });

  it("участник видит отказ на приглашении человека", async () => {
    await save({
      id: "inv-person",
      kind: "person",
      targetId: "person-anna",
      createdBy: "person:local",
      placeId: "local",
      personName: "Anna",
    });
    const wrapper = mountAccept(member);
    await showCode(wrapper, inviteCode("inv-person"));
    expect(wrapper.get(".invite__card").text()).toContain("Anna");
    await wrapper.get(".invite__card button").trigger("click");
    await expect.poll(() => wrapper.find(".invite__error").exists()).toBe(true);
    expect(wrapper.get(".invite__error").text()).toBe("You cannot accept this invite.");
    expect(wrapper.emitted("accepted")).toBeUndefined();
  });

  it("неизвестный код не открывает карточку", async () => {
    const wrapper = mountAccept(owner);
    await showCode(wrapper, "gena-invite:missing");
    expect(wrapper.find(".invite__card").exists()).toBe(false);
    expect(wrapper.get(".invite__error").text()).toBe("This invite code was not found.");
  });
});
