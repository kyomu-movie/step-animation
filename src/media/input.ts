import {readFile} from "node:fs/promises";
import {extname, isAbsolute, relative, resolve} from "node:path";
import sharp from "sharp";
import {parseAnimation, parseStructure} from "../core/schema";
import type {AnimationJson, StepAnimationProps, StructureJson} from "../remotion/types";
import type {ProjectPaths} from "./paths";
import {VIDEO_SPEC} from "./constants";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8")) as unknown;

const toDataUrl = async (path: string): Promise<string> => {
  const mime = MIME_TYPES[extname(path).toLowerCase()];
  if (!mime) throw new Error(`Unsupported render asset: ${path}`);
  return `data:${mime};base64,${(await readFile(path)).toString("base64")}`;
};

const resolveInside = (baseDir: string, relativePath: string): string => {
  if (isAbsolute(relativePath)) throw new Error(`Asset path must be relative: ${relativePath}`);
  const path = resolve(baseDir, relativePath);
  const fromBase = relative(baseDir, path);
  if (fromBase === ".." || fromBase.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error(`Asset path escapes the structure directory: ${relativePath}`);
  }
  return path;
};

const assertPngSize = async (path: string, label: string): Promise<void> => {
  const metadata = await sharp(path).metadata();
  if (
    metadata.format !== "png" ||
    metadata.width !== VIDEO_SPEC.width ||
    metadata.height !== VIDEO_SPEC.height
  ) {
    throw new Error(
      `${label} must be a ${VIDEO_SPEC.width}x${VIDEO_SPEC.height} PNG: ${path}`,
    );
  }
};

export const loadCompositionProps = async (
  paths: ProjectPaths,
  rootDir = process.cwd(),
): Promise<StepAnimationProps> => {
  const structure = parseStructure(await readJson(paths.structureJson));
  const animation = parseAnimation(await readJson(paths.animationJson));
  if (animation.completeAtMs !== 10_000 || animation.holdUntilMs !== 16_000) {
    throw new Error("animation.json must use completeAtMs=10000 and holdUntilMs=16000.");
  }

  const backgroundPath = resolve(rootDir, structure.backgroundAsset);
  await Promise.all([
    assertPngSize(backgroundPath, "Background"),
    assertPngSize(paths.generatedImage, "generated-image.png"),
  ]);

  const assetDataUrls: Record<string, string> = {};
  await Promise.all(
    structure.elements.map(async (element) => {
      if (!element.asset || assetDataUrls[element.asset]) return;
      const assetPath = resolveInside(paths.structureDir, element.asset);
      assetDataUrls[element.asset] = await toDataUrl(assetPath);
    }),
  );

  return {
    structure: structure as StructureJson,
    animation: animation as AnimationJson,
    backgroundDataUrl: await toDataUrl(backgroundPath),
    generatedImageDataUrl: await toDataUrl(paths.generatedImage),
    assetDataUrls,
  };
};
