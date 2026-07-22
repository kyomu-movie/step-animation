export const VIDEO_SPEC = {
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 480,
  completedFrame: 300,
  finalFrame: 479,
  durationSeconds: 16,
  intermediate: {
    codec: "prores" as const,
    profile: "4444" as const,
    pixelFormat: "yuv444p10le" as const,
  },
  delivery: {
    encoder: "libx264" as const,
    profile: "high" as const,
    level: "4.2" as const,
    pixelFormat: "yuv420p" as const,
    bitrate: 12_000_000,
    colorSpace: "bt709" as const,
    colorRange: "tv" as const,
  },
} as const;

export const VIDEO_DURATION_MS =
  (VIDEO_SPEC.durationInFrames / VIDEO_SPEC.fps) * 1000;

export const assertFixedVideoSpec = (value: {
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
}): void => {
  const expected = VIDEO_SPEC;
  if (
    value.width !== expected.width ||
    value.height !== expected.height ||
    value.fps !== expected.fps ||
    value.durationInFrames !== expected.durationInFrames
  ) {
    throw new Error(
      `Video spec must be exactly ${expected.width}x${expected.height}, ` +
        `${expected.fps}fps, ${expected.durationInFrames} frames.`,
    );
  }
};
