// @vitest-environment jsdom
/**
 * Раскладка ChatToolbar: чип проекта уезжает в шапку, полоска кнопок остаётся
 * в панели чата. Ловит регресс вложенного Teleport'а (кнопки → слот → обратно),
 * из‑за которого на Windows/Chrome полоска теряла место в потоке и наползала
 * на ленту.
 */
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, nextTick } from "vue";
import { describe, expect, it } from "vitest";
import ChatToolbar from "./ChatToolbar.vue";

const toolbarProps = {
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
  speechAvailable: true,
  speakingChat: false,
  autoSpeak: false,
  speechRate: 1.75,
  canSpeak: true,
};

describe("ChatToolbar layout", () => {
  it("чип проекта в шапке, полоска кнопок — прямой ребёнок панели чата", async () => {
    const Host = defineComponent({
      components: { ChatToolbar },
      template: `
        <div>
          <header class="topbar">
            <div id="topbar-project" class="topbar__project"></div>
          </header>
          <div class="chat-panel">
            <ChatToolbar v-bind="props" />
            <div class="chat-panel__stage">stage</div>
          </div>
        </div>
      `,
      setup() {
        return { props: toolbarProps };
      },
    });

    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { directives: { tip: {}, longpress: {} } },
    });
    await flushPromises();
    await nextTick();
    await nextTick();

    const topbar = document.querySelector(".topbar");
    const panel = document.querySelector(".chat-panel");
    const tools = document.querySelector(".chat-tools");
    const project = document.querySelector(".chat-panel__toolbar");
    const stage = document.querySelector(".chat-panel__stage");

    expect(tools).toBeTruthy();
    expect(project).toBeTruthy();
    // Чип уехал в шапку одним Teleport'ом.
    expect(topbar?.contains(project!)).toBe(true);
    expect(panel?.contains(project!)).toBe(false);
    // Полоска осталась в панели — без обратного телепорта в слот.
    expect(panel?.contains(tools!)).toBe(true);
    expect(topbar?.contains(tools!)).toBe(false);
    expect(document.getElementById("chat-tools-slot")).toBeNull();
    // Порядок в панели: сначала кнопки, потом stage (лента ниже полоски).
    const panelChildren = [...(panel?.children ?? [])];
    expect(panelChildren.indexOf(tools as Element)).toBeLessThan(
      panelChildren.indexOf(stage as Element),
    );
    expect(tools!.querySelector('[data-tool="new"]')).toBeTruthy();
    expect(tools!.querySelector('[data-tool="history"]')).toBeTruthy();

    wrapper.unmount();
  });
});
