// @vitest-environment jsdom
/**
 * Создание проекта на сервере через стандартную модалку: поле «Где хранить»
 * появляется только при праве manage и подключённых серверах.
 */
import { mount } from "@vue/test-utils";
import { beforeAll, describe, expect, it } from "vitest";
import { useLocale } from "@/i18n";
import type { Project } from "@/domain/session";
import ProjectModal from "./ProjectModal.vue";

beforeAll(() => {
  useLocale().setLocale("ru");
});

const servers = [{ id: "srv1", name: "Gena Cloud" }];

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: "proj-1",
    name: "Работа",
    createdAt: 1,
    updatedAt: 1,
    sessionIds: [],
    ...overrides,
  };
}

describe("ProjectModal: проект на сервере", () => {
  it("без серверов поля «Где хранить» нет", () => {
    const wrapper = mount(ProjectModal, {
      props: { open: true, project: null, canManageRemote: true },
    });
    expect(wrapper.text()).not.toContain("Где хранить");
  });

  it("с правом и серверами показывает выбор и отдаёт serverId", async () => {
    const wrapper = mount(ProjectModal, {
      props: {
        open: true,
        project: null,
        servers,
        canManageRemote: true,
      },
    });
    expect(wrapper.text()).toContain("Где хранить");
    const select = wrapper.find("select");
    expect(select.exists()).toBe(true);
    await select.setValue("srv1");
    await wrapper.find('input[type="text"]').setValue("Облако");
    await wrapper.find("form").trigger("submit");
    expect(wrapper.emitted("save")?.[0]?.[0]).toMatchObject({
      name: "Облако",
      serverId: "srv1",
    });
  });

  it("ограниченный гость не видит выбор сервера", () => {
    const wrapper = mount(ProjectModal, {
      props: {
        open: true,
        project: null,
        servers,
        canManageRemote: false,
      },
    });
    expect(wrapper.find("select").exists()).toBe(false);
  });

  it("у серверного проекта видна метка сервера, удаление только с правом", async () => {
    const project = makeProject({ serverId: "srv1", remoteId: "pr_1" });
    const locked = mount(ProjectModal, {
      props: {
        open: true,
        project,
        servers,
        canManageRemote: false,
      },
    });
    expect(locked.text()).toContain("На сервере");
    expect(locked.text()).toContain("Gena Cloud");
    expect(locked.find(".pmodal__btn--danger").exists()).toBe(false);
    expect(locked.find('input[type="text"]').attributes("readonly")).toBeDefined();

    const open = mount(ProjectModal, {
      props: {
        open: true,
        project,
        servers,
        canManageRemote: true,
      },
    });
    expect(open.find(".pmodal__btn--danger").exists()).toBe(true);
    await open.find(".pmodal__btn--danger").trigger("click");
    expect(open.emitted("remove")?.[0]?.[0]).toBe("proj-1");
  });
});
