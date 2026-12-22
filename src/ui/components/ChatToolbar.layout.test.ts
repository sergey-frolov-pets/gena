// @vitest-environment jsdom
/**
 * Раскладка ChatToolbar: полоска кнопок уезжает в верхнюю строку шапки (#topbar-actions).
 * Ловит регресс, когда кнопки снова прячутся в узкой колонке чата.
 */
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, nextTick } from "vue";
import { describe, expect, it } from "vitest";
import ChatToolbar from "./ChatToolbar.vue";

const toolbarProps = {
  title: "Диалог",
  guestView: false,
  canToggleGuestMode: false,
  guestModeBusy: false,
  tokenMode: false,
  viewValues: false,
  mdMenuOpen: false,
  mdSaved: false,
  mdWithThoughts: false,
  speechAvailable: true,
  speakingChat: false,
  autoSpeak: false,
  speechRate: 1.75,
  canSpeak: true,
  canSummary: true,
};

describe("ChatToolbar layout", () => {
  it("кнопки в верхней строке шапки: #topbar-actions, без щита", async () => {
    const Host = defineComponent({
      components: { ChatToolbar },
      template: `
        <div class="app" style="display:flex;flex-direction:column;height:420px;overflow:hidden">
          <header class="topbar" style="flex:0 0 auto;overflow:hidden;position:relative;z-index:5">
            <div id="topbar-actions" class="topbar-actions"></div>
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
    const toolsSlot = document.getElementById("topbar-actions");
    const tools = document.querySelector(".chat-tools") as HTMLElement;
    expect(tools).toBeTruthy();
    expect(toolsSlot).toBeTruthy();
    expect(document.querySelector(".chat-panel__toolbar")).toBeNull();
    expect(document.querySelector(".psw")).toBeNull();
    expect(toolsSlot?.contains(tools!)).toBe(true);
    expect(panel?.contains(tools!)).toBe(false);
    expect(tools!.querySelector('[data-tool="summary"]')).toBeTruthy();
    expect(tools!.querySelector('[data-tool="markdown"]')).toBeTruthy();
    expect(tools!.querySelector('[data-tool="shield"]')).toBeNull();
    expect(tools!.querySelector('[data-tool="new"]')).toBeNull();
    const topbarBox = topbar.getBoundingClientRect();
    const toolsBox = tools.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    expect(toolsBox.bottom).toBeLessThanOrEqual(topbarBox.bottom + 0.5);
    expect(panelBox.top).toBeGreaterThanOrEqual(topbarBox.bottom - 0.5);

    wrapper.unmount();
  });
});
