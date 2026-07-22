import {runProcess} from "./process";

export type ProbeStream = {
  index: number;
  codec_name?: string;
  codec_tag_string?: string;
  codec_type?: "video" | "audio" | string;
  profile?: string;
  level?: number;
  width?: number;
  height?: number;
  pix_fmt?: string;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  nb_frames?: string;
  nb_read_frames?: string;
  duration?: string;
  bit_rate?: string;
  bits_per_raw_sample?: string;
};

export type ProbeResult = {
  streams: ProbeStream[];
  format: {
    filename?: string;
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
};

export const probeMedia = async (ffprobe: string, path: string): Promise<ProbeResult> => {
  const stdout = await runProcess(ffprobe, [
    "-v",
    "error",
    "-count_frames",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    path,
  ]);
  const parsed = JSON.parse(stdout.toString("utf8")) as Partial<ProbeResult>;
  if (!Array.isArray(parsed.streams) || !parsed.format) {
    throw new Error(`ffprobe returned incomplete JSON for ${path}`);
  }
  return parsed as ProbeResult;
};

export const rationalToNumber = (value: string | undefined): number => {
  if (!value) return Number.NaN;
  const [numerator, denominator = "1"] = value.split("/");
  const bottom = Number(denominator);
  return bottom === 0 ? Number.NaN : Number(numerator) / bottom;
};

export const readFrameCount = (stream: ProbeStream): number => {
  for (const value of [stream.nb_read_frames, stream.nb_frames]) {
    const count = Number(value);
    if (Number.isInteger(count) && count >= 0) return count;
  }
  return Number.NaN;
};

export const readBitrate = (probe: ProbeResult, stream: ProbeStream): number => {
  const streamRate = Number(stream.bit_rate);
  if (Number.isFinite(streamRate) && streamRate > 0) return streamRate;
  return Number(probe.format.bit_rate);
};
