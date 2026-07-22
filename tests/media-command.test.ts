import {describe, expect, it} from "vitest";
import {resolveRemotionBinaries} from "../src/media/binaries";
import {VIDEO_SPEC} from "../src/media/constants";
import {buildDeliveryArgs} from "../src/media/transcode";

const valueFor = (args: string[], flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
};

describe("fixed media contract", () => {
  it("locks the Remotion timeline", () => {
    expect(VIDEO_SPEC).toMatchObject({
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 480,
      completedFrame: 300,
      finalFrame: 479,
    });
  });

  it("builds exactly one delivery encode", () => {
    const args = buildDeliveryArgs("source.mov", "delivery.mp4");
    expect(args.filter((arg) => arg === "libx264")).toHaveLength(1);
    expect(valueFor(args, "-profile:v")).toBe("high");
    expect(valueFor(args, "-level:v")).toBe("4.2");
    expect(valueFor(args, "-pix_fmt")).toBe("yuv420p");
    expect(valueFor(args, "-b:v")).toBe("12M");
    expect(valueFor(args, "-color_range")).toBe("tv");
    expect(valueFor(args, "-colorspace")).toBe("bt709");
    expect(valueFor(args, "-movflags")).toBe("+faststart");
    expect(valueFor(args, "-frames:v")).toBe("480");
    expect(args).toContain("-an");
    expect(args.at(-1)).toBe("delivery.mp4");
  });

  it("finds ffmpeg and ffprobe only in the bundled compositor", () => {
    const binaries = resolveRemotionBinaries(process.cwd());
    expect(binaries.ffmpeg).toContain("node_modules");
    expect(binaries.ffmpeg).toContain("@remotion");
    expect(binaries.ffprobe).toContain("@remotion");
  });
});
