import { describe, expect, it } from "vitest";
import {
  actorCanAddPerson,
  buildRoster,
  contactKindOf,
  deviceActor,
  LOCAL_PERSON_ID,
} from "./roster";

describe("contactKindOf", () => {
  it("OpenAI и пул — модели, Pico и HTTP — агенты", () => {
    expect(contactKindOf("openai")).toBe("model");
    expect(contactKindOf("model_pool")).toBe("model");
    expect(contactKindOf("pico_ws")).toBe("agent");
    expect(contactKindOf("http_json")).toBe("agent");
    expect(contactKindOf(undefined)).toBe("agent");
  });
});

describe("deviceActor", () => {
  it("на этом устройстве владелец добавляет людей, гость сервера — нет", () => {
    expect(actorCanAddPerson(deviceActor({ placeIsLocal: true }))).toBe(true);
    expect(actorCanAddPerson(deviceActor({ placeIsLocal: false, serverRole: "owner" }))).toBe(true);
    expect(actorCanAddPerson(deviceActor({ placeIsLocal: false, serverRole: "guest" }))).toBe(false);
  });

  it("админ места добавляет людей и по гостевому коду", () => {
    const actor = deviceActor({ placeIsLocal: false, serverRole: "guest", peopleStatus: "admin" });
    expect(actor.status).toBe("admin");
    expect(actorCanAddPerson(actor)).toBe(true);
  });
});

describe("buildRoster", () => {
  it("ставит локального человека первым и делит модели и агентов", () => {
    const rows = buildRoster({
      localPersonName: "Вы",
      actor: deviceActor({ placeIsLocal: true }),
      agents: [
        { id: "m1", name: "Модель", protocol: "openai" },
        { id: "a1", name: "Агент", protocol: "pico_ws" },
      ],
    });
    expect(rows.map((row) => row.id)).toEqual([LOCAL_PERSON_ID, "m1", "a1"]);
    expect(rows[0]).toMatchObject({ kind: "person", status: "owner", name: "Вы" });
    expect(rows[1]?.kind).toBe("model");
    expect(rows[2]?.kind).toBe("agent");
  });

  it("берёт статус из сохранённого состава", () => {
    const rows = buildRoster({
      localPersonName: "Вы",
      actor: deviceActor({ placeIsLocal: false, serverRole: "guest" }),
      agents: [{ id: "a1", name: "Агент" }],
      memberships: [
        {
          id: "mem-1",
          scope: "place",
          scopeId: "srv",
          memberId: "a1",
          memberKind: "agent",
          status: "admin",
          role: "код",
          canAddOwnModel: false,
        },
      ],
    });
    expect(rows[0]?.status).toBe("member");
    expect(rows[1]).toMatchObject({ status: "admin", role: "код" });
  });
});
