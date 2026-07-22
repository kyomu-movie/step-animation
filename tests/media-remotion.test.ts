import {describe, expect, it} from "vitest";
import {animationProgress} from "../src/remotion/StepAnimation";
import {relationCommandsToPath} from "../src/remotion/relation-path";

describe("Remotion scene mechanics", () => {
  it("uses absolute millisecond timing for fades and draws", () => {
    const item = {
      elementId: "a",
      order: 0,
      delayMs: 1000,
      durationMs: 500,
      motion: "fade" as const,
    };
    expect(animationProgress(999, item)).toBe(0);
    expect(animationProgress(1250, item)).toBeCloseTo(0.5);
    expect(animationProgress(1500, item)).toBe(1);
  });

  it("maps normalized M/L/Q/C relation commands to the full canvas", () => {
    expect(
      relationCommandsToPath(
        [
          {type: "M", x: 0, y: 0},
          {type: "L", x: 1000, y: 1000},
          {type: "Q", cx: 500, cy: 250, x: 750, y: 500},
          {type: "C", c1x: 0, c1y: 0, c2x: 1000, c2y: 1000, x: 500, y: 500},
        ],
        1920,
        1080,
      ),
    ).toBe("M0 0 L1920 1080 Q960 270 1440 540 C0 0 1920 1080 960 540");
  });
});
