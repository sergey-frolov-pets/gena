// @vitest-environment jsdom
/**
 * Раскладка ChatToolbar: чип и полоска кнопок уезжают в шапку двумя
 * параллельными Teleport'ами (#topbar-project / #topbar-tools). Ловит регресс,
 * когда кнопки снова прячутся в узкой колонке чата на широком экране.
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
  it("чип и кнопки в шапке: #topbar-project и #topbar-tools", async () => {
    const Host = defineComponent({
      components: { ChatToolbar },
      template: `
        <div class="app" style="display:flex;flex-direction:column;height:420px;overflow:hidden">
          <header class="topbar" style="flex:0 0 auto;overflow:hidden;position:relative;z-index:5">
            <div id="topbar-project" class="topbar__project"></div>
            <div id="topbar-tools" class="topbar-tools"></div>
          </header>
          <div class="chat-panel" style="flex:1 1 auto;min-height:0">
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

    const topbar = document.querySelector(".topbar") as HTMLElement;
    const panel = document.querySelector(".chat-panel") as HTMLElement;
    const toolsSlot = document.getElementById("topbar-tools");
    const tools = document.querySelector(".chat-tools") as HTMLElement;
    const project = document.querySelector(".chat-panel__toolbar");

    expect(tools).toBeTruthy();
    expect(project).toBeTruthy();
    expect(toolsSlot).toBeTruthy();
    // Чип уехал в шапку.
    expect(topbar?.contains(project!)).toBe(true);
    expect(panel?.contains(project!)).toBe(false);
    // Кнопки — во второй строке шапки, не в колонке чата.
    expect(toolsSlot?.contains(tools!)).toBe(true);
    expect(panel?.contains(tools!)).toBe(false);
    expect(document.getElementById("chat-tools-slot")).toBeNull();
    expect(tools!.querySelector('[data-tool="new"]')).toBeTruthy();
    expect(tools!.querySelector('[data-tool="history"]')).toBeTruthy();
    // Шапка не сжимается под чат: кнопки не пересекаются с панелью.
    const topbarBox = topbar.getBoundingClientRect();
    const toolsBox = tools.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    expect(toolsBox.bottom).toBeLessThanOrEqual(topbarBox.bottom + 0.5);
    expect(panelBox.top).toBeGreaterThanOrEqual(topbarBox.bottom - 0.5);

    wrapper.unmount();
  });
});
