import {createHash} from "node:crypto";
import sharp from "sharp";
import {VIDEO_SPEC} from "./constants";
import {assertMoovBeforeMdat} from "./mp4";
import {
  probeMedia,
  rationalToNumber,
  readBitrate,
  readFrameCount,
  type ProbeResult,
  type ProbeStream,
} from "./probe";
import {runProcess} from "./process";

export type VerifiedVideo = {
  path: string;
  codec: string;
  profile: string;
  pixelFormat: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationSeconds: number;
  bitrate?: number;
  frame300Digest: string;
  finalFrameDigest: string;
  holdFrameCheck: HoldFrameCheck;
};

export type HoldFrameCheck = {
  mode: "exact" | "lossy-tolerance";
  changedSamples: number;
  totalSamples: number;
  changedRatio: number;
  maxAbsoluteDelta: number;
  meanAbsoluteDelta: number;
};

export type VideoVerificationReport = {
  ok: true;
  intermediate: VerifiedVideo;
  final: VerifiedVideo & {faststartBoxOrder: string[]};
};

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const videoStream = (probe: ProbeResult, path: string): ProbeStream => {
  const videos = probe.streams.filter((stream) => stream.codec_type === "video");
  expect(videos.length === 1, `${path} must contain exactly one video stream.`);
  const audio = probe.streams.filter((stream) => stream.codec_type === "audio");
  expect(audio.length === 0, `${path} must be silent and contain no audio stream.`);
  return videos[0]!;
};

const verifyFixedGeometry = (
  probe: ProbeResult,
  stream: ProbeStream,
  path: string,
): Omit<
  VerifiedVideo,
  | "path"
  | "codec"
  | "profile"
  | "pixelFormat"
  | "frame300Digest"
  | "finalFrameDigest"
  | "holdFrameCheck"
> => {
  expect(
    stream.width === VIDEO_SPEC.width && stream.height === VIDEO_SPEC.height,
    `${path} must be exactly ${VIDEO_SPEC.width}x${VIDEO_SPEC.height}.`,
  );
  const fps = rationalToNumber(stream.avg_frame_rate ?? stream.r_frame_rate);
  expect(Math.abs(fps - VIDEO_SPEC.fps) < 0.000_001, `${path} must be exactly 30fps.`);
  const frames = readFrameCount(stream);
  expect(frames === VIDEO_SPEC.durationInFrames, `${path} must contain exactly 480 frames.`);
  const durationSeconds = Number(stream.duration ?? probe.format.duration);
  expect(
    Number.isFinite(durationSeconds) &&
      Math.abs(durationSeconds - VIDEO_SPEC.durationSeconds) <= 0.5 / VIDEO_SPEC.fps,
    `${path} must be exactly 16 seconds within half a frame.`,
  );
  return {
    width: stream.width,
    height: stream.height,
    fps,
    frames,
    durationSeconds,
  };
};

export const readHoldFrameDigests = async (
  ffmpeg: string,
  path: string,
  allowLossyTolerance = false,
): Promise<{
  frame300Digest: string;
  finalFrameDigest: string;
  holdFrameCheck: HoldFrameCheck;
}> => {
  const readFrame = async (frame: number): Promise<{png: Buffer; digest: string}> => {
    const png = await runProcess(ffmpeg, [
      "-v",
      "error",
      "-i",
      path,
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      `trim=start_frame=${frame}:end_frame=${frame + 1}`,
      "-frames:v",
      "1",
      "-c:v",
      "png",
      "-f",
      "image2pipe",
      "-",
    ]);
    expect(png.length > 0, `${path} did not yield frame ${frame}.`);
    return {png, digest: createHash("sha256").update(png).digest("hex")};
  };
  const [completed, final] = await Promise.all([
    readFrame(VIDEO_SPEC.completedFrame),
    readFrame(VIDEO_SPEC.finalFrame),
  ]);
  if (completed.digest === final.digest) {
    return {
      frame300Digest: completed.digest,
      finalFrameDigest: final.digest,
      holdFrameCheck: {
        mode: "exact",
        changedSamples: 0,
        totalSamples: VIDEO_SPEC.width * VIDEO_SPEC.height * 3,
        changedRatio: 0,
        maxAbsoluteDelta: 0,
        meanAbsoluteDelta: 0,
      },
    };
  }

  expect(
    allowLossyTolerance,
    `${path} changes after frame 300; the lossless final hold is not exact.`,
  );
  const [completedRaw, finalRaw] = await Promise.all(
    [completed.png, final.png].map((png) =>
      sharp(png)
        .removeAlpha()
        .toColourspace("srgb")
        .raw()
        .toBuffer({resolveWithObject: true}),
    ),
  );
  expect(
    completedRaw.info.width === finalRaw.info.width &&
      completedRaw.info.height === finalRaw.info.height &&
      completedRaw.info.channels === finalRaw.info.channels &&
      completedRaw.data.length === finalRaw.data.length,
    `${path} hold frames cannot be compared because their decoded geometry differs.`,
  );
  let changedSamples = 0;
  let maxAbsoluteDelta = 0;
  let absoluteDeltaSum = 0;
  for (let index = 0; index < completedRaw.data.length; index += 1) {
    const delta = Math.abs(completedRaw.data[index]! - finalRaw.data[index]!);
    if (delta > 0) changedSamples += 1;
    if (delta > maxAbsoluteDelta) maxAbsoluteDelta = delta;
    absoluteDeltaSum += delta;
  }
  const totalSamples = completedRaw.data.length;
  const changedRatio = changedSamples / totalSamples;
  const meanAbsoluteDelta = absoluteDeltaSum / totalSamples;
  const holdFrameCheck: HoldFrameCheck = {
    mode: "lossy-tolerance",
    changedSamples,
    totalSamples,
    changedRatio,
    maxAbsoluteDelta,
    meanAbsoluteDelta,
  };
  expect(
    maxAbsoluteDelta <= 8 && changedRatio <= 0.02 && meanAbsoluteDelta <= 0.05,
    `${path} changes visibly after frame 300 ` +
      `(max delta ${maxAbsoluteDelta}, changed ratio ${changedRatio.toFixed(6)}, ` +
      `mean delta ${meanAbsoluteDelta.toFixed(6)}).`,
  );
  return {
    frame300Digest: completed.digest,
    finalFrameDigest: final.digest,
    holdFrameCheck,
  };
};

export const verifyIntermediate = async (
  ffprobe: string,
  ffmpeg: string,
  path: string,
): Promise<VerifiedVideo> => {
  const probe = await probeMedia(ffprobe, path);
  const stream = videoStream(probe, path);
  const fixed = verifyFixedGeometry(probe, stream, path);
  expect(stream.codec_name === "prores", `${path} must use ProRes.`);
  const is4444 =
    stream.profile?.toLowerCase().includes("4444") ||
    stream.profile === "4" ||
    stream.codec_tag_string === "ap4h";
  expect(is4444, `${path} must use ProRes 4444.`);
  // ProRes 4444 stores 10-bit renderer input in a 12-bit coded profile; decoders may report either.
  expect(
    stream.pix_fmt === "yuv444p10le" || stream.pix_fmt === "yuv444p12le",
    `${path} must preserve at least 10-bit 4:4:4 samples.`,
  );
  if (stream.bits_per_raw_sample) {
    expect(Number(stream.bits_per_raw_sample) >= 10, `${path} must preserve at least 10-bit samples.`);
  }
  const {frame300Digest, finalFrameDigest, holdFrameCheck} = await readHoldFrameDigests(
    ffmpeg,
    path,
  );
  return {
    path,
    codec: stream.codec_name,
    profile: stream.profile ?? "",
    pixelFormat: stream.pix_fmt,
    ...fixed,
    bitrate: readBitrate(probe, stream),
    frame300Digest,
    finalFrameDigest,
    holdFrameCheck,
  };
};

export const verifyFinal = async (
  ffprobe: string,
  ffmpeg: string,
  path: string,
): Promise<VerifiedVideo & {faststartBoxOrder: string[]}> => {
  const probe = await probeMedia(ffprobe, path);
  const stream = videoStream(probe, path);
  const fixed = verifyFixedGeometry(probe, stream, path);
  expect(stream.codec_name === "h264", `${path} must use H.264.`);
  expect(
    stream.profile?.toLowerCase() === "high" || stream.profile === "100",
    `${path} must use the H.264 High profile.`,
  );
  expect(stream.level === 42, `${path} must use H.264 level 4.2.`);
  expect(stream.pix_fmt === "yuv420p", `${path} must use yuv420p.`);
  expect(stream.color_range === "tv", `${path} must use limited (tv) range.`);
  expect(stream.color_space === "bt709", `${path} must declare BT.709 color space.`);
  if (stream.color_transfer) {
    expect(stream.color_transfer === "bt709", `${path} must declare BT.709 transfer.`);
  }
  if (stream.color_primaries) {
    expect(stream.color_primaries === "bt709", `${path} must declare BT.709 primaries.`);
  }
  const bitrate = readBitrate(probe, stream);
  const tolerance = VIDEO_SPEC.delivery.bitrate * 0.15;
  expect(
    Math.abs(bitrate - VIDEO_SPEC.delivery.bitrate) <= tolerance,
    `${path} bitrate must be approximately 12Mbps; got ${bitrate}.`,
  );
  const boxes = await assertMoovBeforeMdat(path);
  // Inter-frame H.264 can decode two visually identical source frames a few integer
  // samples apart. The ProRes source above remains the bit-exact hold authority.
  const {frame300Digest, finalFrameDigest, holdFrameCheck} = await readHoldFrameDigests(
    ffmpeg,
    path,
    true,
  );
  return {
    path,
    codec: stream.codec_name,
    profile: stream.profile ?? "",
    pixelFormat: stream.pix_fmt,
    ...fixed,
    bitrate,
    frame300Digest,
    finalFrameDigest,
    holdFrameCheck,
    faststartBoxOrder: boxes.map((box) => box.type),
  };
};

export const verifyVideoSet = async (options: {
  ffprobe: string;
  ffmpeg: string;
  intermediate: string;
  final: string;
}): Promise<VideoVerificationReport> => ({
  ok: true,
  intermediate: await verifyIntermediate(options.ffprobe, options.ffmpeg, options.intermediate),
  final: await verifyFinal(options.ffprobe, options.ffmpeg, options.final),
});
