// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { LOCAL_PERSON_ID } from "@/domain/messenger/roster";
import RoomRoster from "./RoomRoster.vue";

const rows = [
  { id: LOCAL_PERSON_ID, kind: "person" as const, name: "You", status: "owner" as const },
  { id: "agent-1", kind: "agent" as const, name: "Helper", status: "member" as const },
];

describe("RoomRoster", () => {
  it("владелец канала видит форму добавления человека", () => {
    const wrapper = mount(RoomRoster, {
      props: { rows, canAddPerson: true, channel: true, canManage: true, engageIds: ["agent-1"] },
    });
    expect(wrapper.find(".roster__add").exists()).toBe(true);
    expect(wrapper.text()).toContain("Add person");
  });

  it("в чате владелец отмечает, кого можно звать", async () => {
    const wrapper = mount(RoomRoster, {
      props: {
        rows: [...rows, { id: "model-1", kind: "model" as const, name: "GPT", status: "member" as const }],
        canAddPerson: true,
        engageable: true,
        canManage: true,
        engageIds: ["agent-1"],
      },
    });
    const boxes = wrapper.findAll(".roster__engage input");
    expect(boxes).toHaveLength(2);
    expect((boxes[0]!.element as HTMLInputElement).checked).toBe(false);
    expect((boxes[1]!.element as HTMLInputElement).checked).toBe(true);
    await boxes[0]!.setValue(true);
    expect(wrapper.emitted("toggle-engage")?.[0]).toEqual(["model-1"]);
  });

  it("участник канала не видит форму добавления человека", () => {
    const wrapper = mount(RoomRoster, {
      props: {
        rows: [{ ...rows[0]!, status: "member" }, rows[1]!],
        canAddPerson: false,
        channel: true,
        canManage: false,
        engageIds: ["agent-1"],
      },
    });
    expect(wrapper.find(".roster__add").exists()).toBe(false);
    expect(wrapper.text()).toContain("Only an owner or admin can add people.");
    expect(wrapper.find(".roster__engage").exists()).toBe(false);
  });
});
