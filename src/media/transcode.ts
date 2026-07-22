import {VIDEO_SPEC} from "./constants";
import {runProcess} from "./process";

const megabits = (bits: number): string => `${bits / 1_000_000}M`;

/** One output, one encoder, one ffmpeg process. */
export const buildDeliveryArgs = (input: string, output: string): string[] => [
  "-hide_banner",
  "-loglevel",
  "warning",
  "-y",
  "-i",
  input,
  "-map",
  "0:v:0",
  "-an",
  "-sn",
  "-dn",
  "-vf",
  "scale=in_color_matrix=bt709:out_color_matrix=bt709:in_range=tv:out_range=tv,format=yuv420p",
  "-c:v",
  VIDEO_SPEC.delivery.encoder,
  "-preset",
  "medium",
  "-profile:v",
  VIDEO_SPEC.delivery.profile,
  "-level:v",
  VIDEO_SPEC.delivery.level,
  "-pix_fmt",
  VIDEO_SPEC.delivery.pixelFormat,
  "-b:v",
  megabits(VIDEO_SPEC.delivery.bitrate),
  "-minrate",
  megabits(VIDEO_SPEC.delivery.bitrate),
  "-maxrate",
  megabits(VIDEO_SPEC.delivery.bitrate),
  "-bufsize",
  megabits(VIDEO_SPEC.delivery.bitrate * 2),
  "-x264-params",
  "nal-hrd=cbr:force-cfr=1",
  "-r",
  String(VIDEO_SPEC.fps),
  "-fps_mode",
  "cfr",
  "-frames:v",
  String(VIDEO_SPEC.durationInFrames),
  "-color_range",
  VIDEO_SPEC.delivery.colorRange,
  "-colorspace",
  VIDEO_SPEC.delivery.colorSpace,
  "-color_primaries",
  VIDEO_SPEC.delivery.colorSpace,
  "-color_trc",
  VIDEO_SPEC.delivery.colorSpace,
  "-movflags",
  "+faststart",
  "-map_metadata",
  "-1",
  output,
];

export const transcodeToDelivery = async (
  ffmpeg: string,
  input: string,
  output: string,
): Promise<void> => {
  const args = buildDeliveryArgs(input, output);
  if (args.filter((arg) => arg === "libx264").length !== 1) {
    throw new Error("Delivery transcode must contain exactly one libx264 encoder.");
  }
  await runProcess(ffmpeg, args);
};
