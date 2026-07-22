import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export interface PrepareImageOptions {
  input: string;
  background: string;
  foregroundOutput: string;
  imageReviewOutput: string;
  width?: number;
  height?: number;
  chroma?: string;
  threshold?: number;
  feather?: number;
}

export interface PrepareImageResult {
  mode: "alpha" | "chroma";
  chroma?: string;
  width: number;
  height: number;
}

export async function prepareImage(options: PrepareImageOptions): Promise<PrepareImageResult> {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const threshold = options.threshold ?? 36;
  const feather = options.feather ?? 24;
  if (threshold < 0 || feather < 0) throw new Error("Chroma threshold and feather must be non-negative");

  const backgroundMetadata = await sharp(options.background).metadata();
  if (backgroundMetadata.width !== width || backgroundMetadata.height !== height) {
    throw new Error(
      `Background must be exactly ${width}x${height}: ${options.background} is ${backgroundMetadata.width ?? "?"}x${backgroundMetadata.height ?? "?"}`,
    );
  }

  const source = sharp(options.input, { failOn: "error" }).rotate();
  const sourceMetadata = await source.metadata();
  const sourceStats = sourceMetadata.hasAlpha ? await source.clone().ensureAlpha().stats() : undefined;
  const meaningfulAlpha =
    sourceMetadata.hasAlpha === true && (sourceStats?.channels[3]?.min ?? 255) < 250;

  const { data, info } = await source
    .resize(width, height, {
      fit: "contain",
      position: "centre",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let mode: PrepareImageResult["mode"] = "alpha";
  let chroma: [number, number, number] | undefined;
  if (!meaningfulAlpha || options.chroma) {
    mode = "chroma";
    chroma = options.chroma ? parseHexColor(options.chroma) : inferBorderColor(data, info.width, info.height);
    applyChromaAlpha(data, chroma, threshold, feather);
  }

  await Promise.all([
    mkdir(path.dirname(options.foregroundOutput), { recursive: true }),
    mkdir(path.dirname(options.imageReviewOutput), { recursive: true }),
  ]);
  await sharp(data, { raw: info }).png().toFile(options.foregroundOutput);
  await sharp(options.background)
    .composite([{ input: data, raw: info, left: 0, top: 0 }])
    .png()
    .toFile(options.imageReviewOutput);

  return {
    mode,
    ...(chroma ? { chroma: rgbToHex(chroma) } : {}),
    width,
    height,
  };
}

function inferBorderColor(data: Buffer, width: number, height: number): [number, number, number] {
  const samples: Array<[number, number, number]> = [];
  const bandX = Math.max(2, Math.min(24, Math.floor(width * 0.02)));
  const bandY = Math.max(2, Math.min(24, Math.floor(height * 0.02)));
  const add = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    if (data[index + 3] >= 240) samples.push([data[index], data[index + 1], data[index + 2]]);
  };
  for (let y = 0; y < height; y += Math.max(1, bandY)) {
    for (let x = 0; x < bandX; x += 2) add(x, y);
    for (let x = width - bandX; x < width; x += 2) add(x, y);
  }
  for (let x = 0; x < width; x += Math.max(1, bandX)) {
    for (let y = 0; y < bandY; y += 2) add(x, y);
    for (let y = height - bandY; y < height; y += 2) add(x, y);
  }
  if (samples.length === 0) throw new Error("Could not infer a chroma color from the image border");
  return [0, 1, 2].map((channel) => median(samples.map((sample) => sample[channel]))) as [
    number,
    number,
    number,
  ];
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function applyChromaAlpha(
  data: Buffer,
  chroma: [number, number, number],
  threshold: number,
  feather: number,
): void {
  const outer = threshold + feather;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] === 0) continue;
    const red = data[index] - chroma[0];
    const green = data[index + 1] - chroma[1];
    const blue = data[index + 2] - chroma[2];
    const distance = Math.sqrt(red * red + green * green + blue * blue);
    let factor = 1;
    if (distance <= threshold) factor = 0;
    else if (feather > 0 && distance < outer) factor = (distance - threshold) / feather;
    data[index + 3] = Math.round(data[index + 3] * factor);
  }
}

export function parseHexColor(value: string): [number, number, number] {
  const match = value.trim().match(/^#?([a-f\d]{6})$/i);
  if (!match) throw new Error(`Chroma must be a six-digit hex color: ${value}`);
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ];
}

function rgbToHex(color: [number, number, number]): string {
  return `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

