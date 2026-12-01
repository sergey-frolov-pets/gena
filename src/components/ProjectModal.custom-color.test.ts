// @vitest-environment jsdom
/**
 * Свой цвет проекта в модалке: радужный кружок с системным пикером и поле hex.
 *
 * Готовая палитра осталась, «авто» осталось; свой цвет хранится тем же полем
 * `Project.color`, только теперь это любой hex, а не шесть заранее заданных.
 */
import { mount } from "@vue/test-utils";
import { beforeAll, describe, expect, it } from "vitest";
import { useLocale } from "@/i18n";
import type { Project } from "@/domain/session";
import ProjectModal from "./ProjectModal.vue";

type Wrapper = ReturnType<typeof mount>;

beforeAll(() => {
  useLocale().setLocale("ru");
});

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

function open(project: Project | null = null): Wrapper {
  return mount(ProjectModal, { props: { open: true, project } });
}

/** Поле hex — последнее текстовое поле модалки (после названия и описания). */
function hexField(wrapper: Wrapper) {
  const inputs = wrapper.findAll('input[type="text"]');
  return inputs[inputs.length - 1];
}

async function submit(wrapper: Wrapper): Promise<{ color: string }> {
  const inputs = wrapper.findAll('input[type="text"]');
  if ((inputs[0].element as HTMLInputElement).value.trim() === "") {
    await inputs[0].setValue("Проверка");
  }
  await wrapper.find("form").trigger("submit");
  const events = wrapper.emitted("save") ?? [];
  return events[events.length - 1]?.[0] as { color: string };
}

describe("ProjectModal: свой цвет", () => {
  it("в модалке есть кружок со своим цветом и поле hex", () => {
    const wrapper = open();
    expect(wrapper.find(".pmodal__color--custom").exists()).toBe(true);
    expect(hexField(wrapper).attributes("placeholder")).toBe("#a1b2c3");
  });

  it("hex вводится без решётки и в верхнем регистре — сохраняется строчными", async () => {
    const wrapper = open();
    await hexField(wrapper).setValue("7C5CFF");
    expect((await submit(wrapper)).color).toBe("#7c5cff");
  });

  it("короткая запись abc разворачивается в #aabbcc", async () => {
    const wrapper = open();
    await hexField(wrapper).setValue("abc");
    expect((await submit(wrapper)).color).toBe("#aabbcc");
  });

  it("недописанный hex подсвечивается, но цвет не портит", async () => {
    const wrapper = open();
    await hexField(wrapper).setValue("#12");
    expect(hexField(wrapper).classes()).toContain("is-bad");
    expect((await submit(wrapper)).color).toBe("");
    await hexField(wrapper).setValue("#12ab34");
    expect(hexField(wrapper).classes()).not.toContain("is-bad");
    expect((await submit(wrapper)).color).toBe("#12ab34");
  });

  it("после ухода из поля мусор откатывается к последнему верному цвету", async () => {
    const wrapper = open();
    await hexField(wrapper).setValue("#123456");
    await hexField(wrapper).setValue("#12");
    await hexField(wrapper).trigger("blur");
    expect((hexField(wrapper).element as HTMLInputElement).value).toBe("#123456");
  });

  it("готовый цвет палитры подставляется в поле hex, повторный клик — «авто»", async () => {
    const wrapper = open();
    const preset = wrapper.findAll(".pmodal__color:not(.pmodal__color--auto):not(.pmodal__color--custom)")[0];
    await preset.trigger("click");
    expect((hexField(wrapper).element as HTMLInputElement).value).toBe("#7c5cff");
    await preset.trigger("click");
    expect((hexField(wrapper).element as HTMLInputElement).value).toBe("");
    expect((await submit(wrapper)).color).toBe("");
  });

  it("проект со своим цветом открывается с подсвеченным кружком и заполненным hex", () => {
    const wrapper = open(makeProject({ color: "#123456" }));
    expect(wrapper.find(".pmodal__color--custom").classes()).toContain("is-on");
    expect((hexField(wrapper).element as HTMLInputElement).value).toBe("#123456");
  });

  it("системный пикер ставит выбранный цвет", async () => {
    const wrapper = open();
    const picker = wrapper.find(".pmodal__picker");
    (picker.element as HTMLInputElement).value = "#00ff88";
    await picker.trigger("input");
    expect((await submit(wrapper)).color).toBe("#00ff88");
  });
});
