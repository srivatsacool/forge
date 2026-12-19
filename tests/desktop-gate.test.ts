import { describe, expect, it } from "vitest";
import {
  isDesktopViewport,
  MIN_DESKTOP_HEIGHT,
  MIN_DESKTOP_WIDTH,
} from "../web/visual/components/DesktopOnlyGate";

describe("DesktopOnlyGate viewport guard", () => {
  it("blocks phone and narrow mobile viewports", () => {
    expect(isDesktopViewport(375, 812)).toBe(false);
    expect(isDesktopViewport(390, 844)).toBe(false);
    expect(isDesktopViewport(768, 1024)).toBe(false);
    expect(isDesktopViewport(MIN_DESKTOP_WIDTH - 1, 900)).toBe(false);
  });

  it("blocks excessively short viewports", () => {
    expect(isDesktopViewport(1280, MIN_DESKTOP_HEIGHT - 1)).toBe(false);
  });

  it("allows laptop and desktop screens at or above threshold", () => {
    expect(isDesktopViewport(MIN_DESKTOP_WIDTH, MIN_DESKTOP_HEIGHT)).toBe(true);
    expect(isDesktopViewport(1280, 720)).toBe(true);
    expect(isDesktopViewport(1920, 1080)).toBe(true);
  });
});
