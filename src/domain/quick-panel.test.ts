import { describe, expect, it } from "vitest";
import {
  QUICK_PANEL_DOCK_GAP_PX,
  QUICK_PANEL_EDGE_PX,
  QUICK_PANEL_MAX_PX,
  quickPanelMaxHeight,
} from "./quick-panel";

describe("quickPanelMaxHeight", () => {
  it("на высоком окне не превышает потолок 340 px", () => {
    expect(
      quickPanelMaxHeight({
        availablePx: 800,
        viewportPx: 900,
      }),
    ).toBe(QUICK_PANEL_MAX_PX);
  });

  it("на низком окне берёт половину высоты экрана", () => {
    expect(
      quickPanelMaxHeight({
        availablePx: 800,
        viewportPx: 480,
      }),
    ).toBe(240);
  });

  it("сжимается до свободного места над доком, чтобы верх списка не обрезался", () => {
    const availablePx = 220;
    expect(
      quickPanelMaxHeight({
        availablePx,
        viewportPx: 800,
      }),
    ).toBe(availablePx - QUICK_PANEL_DOCK_GAP_PX - QUICK_PANEL_EDGE_PX);
  });

  it("при нулевом месте не уходит в отрицательную высоту", () => {
    expect(
      quickPanelMaxHeight({
        availablePx: 4,
        viewportPx: 640,
      }),
    ).toBe(0);
  });
});
