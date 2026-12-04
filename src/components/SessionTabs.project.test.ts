// @vitest-environment jsdom
/**
 * Метка проекта на вкладке: на телефоне одна буква в кружке, не две.
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import SessionTabs from "./SessionTabs.vue";
import type { Project, Session } from "@/storage/types";

const project: Project = {
  id: "p1",
  name: "Дизайн системы",
  createdAt: 1,
  updatedAt: 2,
  sessionIds: ["s1"],
  color: "#2f9e6e",
};

const session: Session = {
  id: "s1",
  title: "Черновик макета",
  agentId: "a1",
  projectId: "p1",
  createdAt: 1,
  updatedAt: 2,
  messageCount: 0,
};

const global = { directives: { tip: {}, longpress: {} } };

describe("SessionTabs: метка проекта", () => {
  it("в кружке одна буква имени проекта", () => {
    const wrapper = mount(SessionTabs, {
      props: {
        tabs: [session],
        activeId: "s1",
        busyIds: new Set<string>(),
        projects: [project],
      },
      global,
    });

    const initials = wrapper.find(".chat-panel__tab-project-initials");
    expect(initials.exists()).toBe(true);
    expect(initials.text()).toBe("Д");
    expect(wrapper.find(".chat-panel__tab-project").attributes("style")).toContain(
      "--dot-color: #2f9e6e",
    );
  });
});
