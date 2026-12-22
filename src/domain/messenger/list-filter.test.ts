import { describe, expect, it } from "vitest";
import { PROJECT_FILTER_ALL, PROJECT_FILTER_NONE, matchesListFilter } from "./list-filter";
import type { RecentRow } from "./recent";

function row(partial: Partial<RecentRow> & Pick<RecentRow, "id">): RecentRow {
  return {
    kind: "session",
    title: partial.id,
    pinned: false,
    updatedAt: 1,
    place: { kind: "local", placeId: "local" },
    room: { id: partial.id, kind: "chat", projectId: null, sessionId: partial.id },
    ...partial,
  };
}

describe("matchesListFilter", () => {
  it("место и проект вместе оставляют только свои строки", () => {
    const localChat = row({ id: "local-chat" });
    const projectChat = row({
      id: "project-chat",
      room: { id: "project-chat", kind: "project", projectId: "sklad", sessionId: "project-chat" },
    });
    const serverChannel = row({
      id: "server-channel",
      kind: "channel",
      place: { kind: "server", placeId: "srv1", remoteSessionId: null },
      room: { id: "server-channel", kind: "channel", projectId: "sklad", sessionId: "s" },
    });

    expect(matchesListFilter(localChat, "local", PROJECT_FILTER_NONE)).toBe(true);
    expect(matchesListFilter(projectChat, "local", PROJECT_FILTER_NONE)).toBe(false);
    expect(matchesListFilter(projectChat, "local", "sklad")).toBe(true);
    expect(matchesListFilter(serverChannel, "local", "sklad")).toBe(false);
    expect(matchesListFilter(serverChannel, "srv1", "sklad")).toBe(true);
    expect(matchesListFilter(serverChannel, null, PROJECT_FILTER_ALL)).toBe(true);
  });

  it("модель, человек и состав режут список вместе с местом", () => {
    const chat = row({ id: "with-helper" });
    const facts = {
      modelIds: ["agent-1"],
      personIds: ["local-person"],
      roleIds: ["code"],
      roleMembers: ["local-person|code"],
    };
    expect(matchesListFilter(chat, "local", PROJECT_FILTER_ALL, { modelId: "agent-1", personId: null, composition: "" }, facts)).toBe(true);
    expect(matchesListFilter(chat, "local", PROJECT_FILTER_ALL, { modelId: "agent-2", personId: null, composition: "" }, facts)).toBe(false);
    expect(matchesListFilter(chat, "local", PROJECT_FILTER_ALL, { modelId: null, personId: "local-person", composition: "roles" }, facts)).toBe(true);
    expect(matchesListFilter(chat, "local", PROJECT_FILTER_ALL, { modelId: null, personId: null, composition: "participants" }, { modelIds: [], personIds: [], roleIds: [], roleMembers: [] })).toBe(false);
  });
});
