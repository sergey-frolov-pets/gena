// @vitest-environment jsdom
/**
 * Smoke-тест вынесенной строки инструментов: компонент монтируется по-настоящему,
 * кнопки на месте и отправляют свои события. Нужен, чтобы перенос из ChatView
 * не разошёлся с шаблоном — юнит-тестов логики для этого мало.
 */
import { readFile } from "node:fs/promises";
import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import ChatToolbar from "./ChatToolbar.vue";

/** В приложении директивы регистрирует main.ts; в тесте — пустые заглушки.
    Teleport заглушен: чип проекта в приложении уезжает в шапку, а здесь
    остаётся в дереве компонента рядом с полоской кнопок. */
const global = { directives: { tip: {}, longpress: {} }, stubs: { teleport: true } };

function mountToolbar(overrides: Record<string, unknown> = {}) {
  return mount(ChatToolbar, {
    props: {
      tabsCount: 0,
      title: "Диалог",
      projects: [],
      activeProjectId: null,
      projectCounts: {},
      looseCount: 0,
      agentsCount: 1,
      guestView: false,
      canToggleGuestMode: false,
      guestModeBusy: false,
      historyOpen: false,
      tokenMode: false,
      viewValues: false,
      privacyModelOn: false,
      privacyModelDown: false,
      privacyShieldHint: "Защищённый режим",
      mdMenuOpen: false,
      mdSaved: false,
      mdWithThoughts: false,
      speechAvailable: false,
      speakingChat: false,
      autoSpeak: false,
      speechRate: 1,
      canSpeak: false,
      ...overrides,
    },
    global,
  });
}

const tool = (wrapper: ReturnType<typeof mountToolbar>, name: string) =>
  wrapper.findAll(`[data-tool="${name}"]`);

describe("ChatToolbar (smoke)", () => {
  it("шапка держит проект и карандаш, без заголовка диалога", () => {
    const wrapper = mountToolbar();
    expect(wrapper.find(".chat-panel__title-text").exists()).toBe(false);
    expect(wrapper.find(".chat-panel__project-new").exists()).toBe(true);
  });

  it("новый диалог эмитит своё событие", async () => {
    const wrapper = mountToolbar();
    await tool(wrapper, "new")[0].trigger("click");
    expect(wrapper.emitted("newSession")).toHaveLength(1);
    // Серверной кнопки в шапке больше нет: серверный диалог создаётся
    // выбором серверного проекта (см. событие `server` у переключателя).
    expect(tool(wrapper, "server")).toHaveLength(0);
  });

  it("без агентов создание диалога недоступно", () => {
    const wrapper = mountToolbar({ agentsCount: 0 });
    expect(tool(wrapper, "new")[0].attributes("disabled")).toBeDefined();
  });

  it("карандаш проекта появляется, когда у диалога нет проекта", () => {
    expect(mountToolbar({ activeProjectId: null }).find(".chat-panel__project-new").exists()).toBe(true);
    expect(mountToolbar({ activeProjectId: "p1" }).find(".chat-panel__project-new").exists()).toBe(false);
  });

  it("кнопка саммари эмитит summary и зеленеет, когда свежее", async () => {
    const wrapper = mountToolbar({ canSummary: true, summaryFresh: true });
    const btn = tool(wrapper, "summary")[0];
    expect(btn.classes()).toContain("is-fresh");
    await btn.trigger("click");
    expect(wrapper.emitted("summary")).toHaveLength(1);
  });

  it("кнопка истории переключает состояние через update:historyOpen", async () => {
    const wrapper = mountToolbar();
    await tool(wrapper, "history")[0].trigger("click");
    expect(wrapper.emitted("update:historyOpen")).toEqual([[true]]);
  });

  it("переключатель вида отдаёт значение наружу", async () => {
    const wrapper = mountToolbar({ tokenMode: true, viewValues: true });
    await tool(wrapper, "values")[0].trigger("click");
    expect(wrapper.emitted("update:viewValues")).toEqual([[false]]);
  });

  it("кнопки справочника и вида появляются только в токеновом диалоге", () => {
    const plain = mountToolbar();
    const token = mountToolbar({ tokenMode: true });
    expect(tool(plain, "shield")).toHaveLength(1); // щит есть всегда
    expect(tool(plain, "values")).toHaveLength(0);
    expect(tool(plain, "dictionary")).toHaveLength(0);
    expect(tool(token, "values")).toHaveLength(1);
    expect(tool(token, "dictionary")).toHaveLength(1);
  });

  it("кнопка «писать/читать» появляется только когда режим переключаем", async () => {
    const hidden = mountToolbar();
    expect(hidden.findAll('[aria-pressed="true"]').some((b) => b.classes().includes("is-on"))).toBe(
      false,
    );

    const wrapper = mountToolbar({ canToggleGuestMode: true, guestView: true });
    const toggle = wrapper.findAll(".chat-panel__tool").find((b) => b.classes().includes("is-on"));
    expect(toggle).toBeTruthy();
    await toggle!.trigger("click");
    expect(wrapper.emitted("toggleGuestMode")).toHaveLength(1);
  });

  it("бейдж «S» появляется, когда защиту держит модель", () => {
    const wrapper = mountToolbar({ privacyModelOn: true, tokenMode: true });
    expect(wrapper.find(".chat-panel__shield-badge").exists()).toBe(true);
    expect(wrapper.get(".chat-panel__shield-badge").classes()).not.toContain("is-down");
  });

  it("S-бейдж в углу кнопки (1px), а не на контуре щита (5px)", async () => {
    // Регресс: вынос стилей из ChatView вернул right/bottom: 5px — буква
    // садилась на обводку щита. Фикс 75e17e4: 1px.
    // Путь от cwd (корень репо): в jsdom import.meta.url не file://.
    const css = new TextDecoder().decode(
      await readFile("src/ui/styles/chat/controls.css"),
    );
    const block = css.match(/\.chat-panel__shield-badge\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/right:\s*1px/);
    expect(block).toMatch(/bottom:\s*1px/);
    expect(block).not.toMatch(/right:\s*5px/);
    expect(block).not.toMatch(/bottom:\s*5px/);
  });

  it("щит в токеновом режиме нажат, бейдж упавшей модели помечен", () => {
    const wrapper = mountToolbar({ privacyModelOn: true, privacyModelDown: true, tokenMode: true });
    expect(tool(wrapper, "shield")[0].attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".chat-panel__shield-badge").classes()).toContain("is-down");
  });

  it("меню «Сохранить в md» открывается по кнопке и отдаёт элемент наружу", async () => {
    const wrapper = mountToolbar();
    await tool(wrapper, "markdown")[0].trigger("click");
    expect(wrapper.emitted("toggleMdMenu")).toHaveLength(1);

    await wrapper.setProps({ mdMenuOpen: true });
    expect(wrapper.find(".chat-panel__md-menu").exists()).toBe(true);
    expect(wrapper.vm.menuEl).toBeInstanceOf(HTMLElement);
  });

  it("кнопка «Сохранить» в меню отдаёт галочку размышлений", async () => {
    const wrapper = mountToolbar({ mdMenuOpen: true, mdWithThoughts: true });
    await wrapper.get(".chat-panel__md-run").trigger("click");
    expect(wrapper.emitted("saveMarkdown")).toEqual([[true]]);
  });

  it("галочка размышлений меняет состояние через update:mdWithThoughts", async () => {
    const wrapper = mountToolbar({ mdMenuOpen: true });
    await wrapper.get(".chat-panel__md-check").setValue(true);
    expect(wrapper.emitted("update:mdWithThoughts")).toEqual([[true]]);
  });

  it("без открытого диалога «Сохранить в md» недоступно", () => {
    const wrapper = mountToolbar({ title: null });
    expect(tool(wrapper, "markdown")[0].attributes("disabled")).toBeDefined();
  });

  it("озвучка при доступном синтезе: кнопка речи и единое меню скорости", () => {
    const wrapper = mountToolbar({ speechAvailable: true, canSpeak: false });
    expect(tool(wrapper, "speak")).toHaveLength(1);
    // Отдельной кнопки авто-озвучки больше нет — режим живёт в меню скорости.
    expect(tool(wrapper, "autospeak")).toHaveLength(0);
    // Меню-чип показывает текущую скорость; toggle и список скоростей — внутри.
    expect(wrapper.get(".srm__chip").text()).toContain("1×");
    expect(tool(wrapper, "speak")[0].attributes("disabled")).toBeDefined();
  });

  it("скорость и авто-озвучка уходят наверх из меню", async () => {
    const wrapper = mountToolbar({ speechAvailable: true });

    // Скорость: раскрываем меню и выбираем 1.5× в списке.
    await wrapper.get(".srm__chip").trigger("click");
    const rateRow = wrapper
      .findAll('[role="menuitemradio"]')
      .find((r) => r.text().includes("1.5×"));
    await rateRow!.trigger("click");
    expect(wrapper.emitted("rateChange")).toEqual([[1.5]]);

    // Авто-озвучка: переключатель в меню отдаёт значение наружу.
    await wrapper.get(".srm__chip").trigger("click");
    await wrapper.get(".srm__row--toggle").trigger("click");
    expect(wrapper.emitted("toggleAutoSpeak")).toEqual([[true]]);
  });
});
