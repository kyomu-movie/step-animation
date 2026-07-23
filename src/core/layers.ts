import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import {
  NORMALIZED_SIZE,
  relationPathToSvgPath,
  type DiagramElement,
  type NormalizedBox,
  type StructureDocument,
} from "./schema.js";
import { GLOBAL_PRESENTATION_SETTINGS } from "./presentation-settings.js";

export interface ExtractLayersOptions {
  structure: StructureDocument;
  foreground: string;
  background: string;
  layersDir: string;
  previewsDir: string;
  generatedImage: string;
  contactSheet: string;
}

export interface ExtractLayersResult {
  structure: StructureDocument;
  layerFiles: string[];
  previewFiles: string[];
  generatedImage: string;
  contactSheet: string;
}

export function attachCanonicalLayerAssets(structure: StructureDocument): StructureDocument {
  return {
    ...structure,
    elements: structure.elements.map((element) => ({
      ...element,
      asset: `layers/${element.id}.png`,
    })),
  };
}

export async function extractLayers(options: ExtractLayersOptions): Promise<ExtractLayersResult> {
  const structure = attachCanonicalLayerAssets(options.structure);
  await Promise.all([
    mkdir(options.layersDir, { recursive: true }),
    mkdir(options.previewsDir, { recursive: true }),
    mkdir(path.dirname(options.generatedImage), { recursive: true }),
  ]);

  const layerFiles: string[] = [];
  const previewFiles: string[] = [];
  for (const element of structure.elements) {
    const layerFile = path.join(options.layersDir, `${element.id}.png`);
    if (element.kind === "text") {
      const pixels = normalizedBoxToPixels(element.box, structure.canvas);
      await renderBundledTextLayer(element, pixels.width, pixels.height, layerFile);
    } else if (element.kind === "icon") {
      const pixels = normalizedBoxToPixels(element.box, structure.canvas);
      await sharp(options.foreground)
        .ensureAlpha()
        .extract(pixels)
        .png()
        .toFile(layerFile);
    } else {
      const svg = buildArrowLayerSvg(element, structure.canvas.width, structure.canvas.height);
      const svgFile = path.join(options.layersDir, `${element.id}.svg`);
      const previewFile = path.join(options.previewsDir, `${element.id}.png`);
      await writeFile(svgFile, svg, "utf8");
      await sharp(Buffer.from(svg)).png().toFile(layerFile);
      await createArrowPreview(layerFile, previewFile);
      previewFiles.push(previewFile);
    }
    layerFiles.push(layerFile);
  }

  await rebuildGeneratedImage(structure, options.background, options.layersDir, options.generatedImage);
  await createContactSheet(structure, options.layersDir, options.contactSheet);
  return {
    structure,
    layerFiles,
    previewFiles,
    generatedImage: options.generatedImage,
    contactSheet: options.contactSheet,
  };
}

interface FontSubset {
  file: string;
  ranges: Array<[number, number]>;
}

const requireFromHere = createRequire(import.meta.url);
const fontSubsetCache = new Map<700 | 900, FontSubset[]>();

export function bundledFontFileForCodePoint(codePoint: number, weight: 700 | 900): string {
  const subset = loadFontSubsets(weight).find((candidate) =>
    candidate.ranges.some(([start, end]) => codePoint >= start && codePoint <= end),
  );
  if (!subset) {
    throw new Error(
      `Bundled Noto Sans JP ${weight} has no glyph mapping for U+${codePoint.toString(16).toUpperCase()}`,
    );
  }
  return subset.file;
}

function loadFontSubsets(weight: 700 | 900): FontSubset[] {
  const cached = fontSubsetCache.get(weight);
  if (cached) return cached;
  const cssFile = requireFromHere.resolve(`@fontsource/noto-sans-jp/${weight}.css`);
  const css = readFileSync(cssFile, "utf8");
  const subsets: FontSubset[] = [];
  const blockPattern = /src:\s*url\(\.\/files\/([^)]*\.woff2)\)[\s\S]*?unicode-range:\s*([^;]+);/g;
  for (const match of css.matchAll(blockPattern)) {
    const ranges = match[2].split(",").map((raw): [number, number] => {
      const [start, end] = raw.trim().replace(/^U\+/i, "").split("-");
      return [Number.parseInt(start, 16), Number.parseInt(end ?? start, 16)];
    });
    subsets.push({ file: path.resolve(path.dirname(cssFile), "files", match[1]), ranges });
  }
  if (subsets.length === 0) throw new Error(`Could not load bundled Noto Sans JP ${weight}`);
  fontSubsetCache.set(weight, subsets);
  return subsets;
}

interface RenderedTextGlyph {
  input: Buffer;
  width: number;
  height: number;
}

interface RenderedTextLine {
  glyphs: Array<RenderedTextGlyph | undefined>;
  widths: number[];
  width: number;
}

const renderedGlyphCache = new Map<string, Promise<RenderedTextGlyph>>();

async function renderBundledGlyph(
  character: string,
  fontWeight: 700 | 900,
  fontSize: number,
  color: string,
): Promise<RenderedTextGlyph> {
  const cacheKey = `${character}|${fontWeight}|${fontSize}|${color}`;
  const cached = renderedGlyphCache.get(cacheKey);
  if (cached) return cached;
  const rendered = (async (): Promise<RenderedTextGlyph> => {
    const fontfile = bundledFontFileForCodePoint(character.codePointAt(0)!, fontWeight);
    const input = await sharp({
      text: {
        text: `<span foreground="${color}" font_weight="${fontWeight}" size="${Math.round(fontSize * 1024)}">${escapeXml(character)}</span>`,
        font: "Noto Sans JP",
        fontfile,
        rgba: true,
        dpi: 72,
      },
    })
      .png()
      .toBuffer();
    const metadata = await sharp(input).metadata();
    return {
      input,
      width: metadata.width ?? fontSize,
      height: metadata.height ?? fontSize,
    };
  })();
  renderedGlyphCache.set(cacheKey, rendered);
  return rendered;
}

export interface BundledTextMeasurement {
  width: number;
  height: number;
  letterSpacing: number;
  lineHeight: number;
}

async function layoutBundledText(element: DiagramElement): Promise<{
  lines: RenderedTextLine[];
  measurement: BundledTextMeasurement;
}> {
  if (element.kind !== "text" || !element.textStyle) {
    throw new Error(`Text element ${element.id} requires textStyle`);
  }
  const style = element.textStyle;
  const letterSpacing =
    style.letterSpacing ??
    Math.ceil(style.fontSize * (element.textRole === "title" ? 0.08 : 0.04));
  const lineHeight = Math.ceil(style.fontSize * (style.lineHeight ?? 1.35));
  const renderedLines: RenderedTextLine[] = [];

  for (const line of element.label.split(/\r?\n/)) {
    const glyphs: Array<RenderedTextGlyph | undefined> = [];
    const widths: number[] = [];
    for (const character of Array.from(line)) {
      if (/\s/u.test(character)) {
        glyphs.push(undefined);
        widths.push(character === "　" ? style.fontSize : Math.ceil(style.fontSize * 0.34));
        continue;
      }
      const glyph = await renderBundledGlyph(
        character,
        style.fontWeight,
        style.fontSize,
        style.color,
      );
      glyphs.push(glyph);
      widths.push(glyph.width);
    }
    const spacingWidth = Math.max(0, widths.length - 1) * letterSpacing;
    renderedLines.push({
      glyphs,
      widths,
      width: widths.reduce((sum, value) => sum + value, 0) + spacingWidth,
    });
  }

  const totalHeight = renderedLines.length * lineHeight;
  return {
    lines: renderedLines,
    measurement: {
      width: Math.max(0, ...renderedLines.map((line) => line.width)),
      height: totalHeight,
      letterSpacing,
      lineHeight,
    },
  };
}

export async function measureBundledTextLayer(
  element: DiagramElement,
): Promise<BundledTextMeasurement> {
  return (await layoutBundledText(element)).measurement;
}

export async function renderBundledTextLayer(
  element: DiagramElement,
  width: number,
  height: number,
  output: string,
): Promise<void> {
  const style = element.textStyle!;
  const { lines: renderedLines, measurement } = await layoutBundledText(element);
  const horizontalPadding = 24;
  const verticalPadding = 12;
  if (
    measurement.width > width - horizontalPadding * 2 ||
    measurement.height > height - verticalPadding * 2
  ) {
    throw new Error(
      `Text element ${element.id} does not fit its box: ${Math.ceil(measurement.width)}x${measurement.height} text in ${width}x${height}`,
    );
  }

  const lineHeight = measurement.lineHeight;
  const totalHeight = measurement.height;
  const firstTop = Math.floor((height - totalHeight) / 2);
  const overlays: OverlayOptions[] = [];
  for (const [lineIndex, line] of renderedLines.entries()) {
    let cursor =
      style.align === "left"
        ? 0
        : style.align === "right"
          ? width - line.width
          : (width - line.width) / 2;
    for (let index = 0; index < line.glyphs.length; index += 1) {
      const glyph = line.glyphs[index];
      if (glyph) {
        overlays.push({
          input: glyph.input,
          left: Math.round(cursor),
          top: Math.round(firstTop + lineIndex * lineHeight + (lineHeight - glyph.height) / 2),
        });
      }
      cursor += line.widths[index] +
        (index < line.widths.length - 1 ? measurement.letterSpacing : 0);
    }
  }
  await sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(overlays)
    .png()
    .toFile(output);
}

export function normalizedBoxToPixels(
  box: NormalizedBox,
  canvas: { width: number; height: number },
): { left: number; top: number; width: number; height: number } {
  const left = Math.floor((box.x / NORMALIZED_SIZE) * canvas.width);
  const top = Math.floor((box.y / NORMALIZED_SIZE) * canvas.height);
  const right = Math.ceil(((box.x + box.width) / NORMALIZED_SIZE) * canvas.width);
  const bottom = Math.ceil(((box.y + box.height) / NORMALIZED_SIZE) * canvas.height);
  return {
    left,
    top,
    width: Math.max(1, Math.min(canvas.width, right) - left),
    height: Math.max(1, Math.min(canvas.height, bottom) - top),
  };
}

export function buildArrowLayerSvg(
  element: DiagramElement,
  width = 1920,
  height = 1080,
): string {
  if (element.kind !== "arrow" || !element.relationPath) {
    throw new Error(`Arrow element ${element.id} requires relationPath`);
  }
  const markerId = `arrowhead-${element.id}`;
  const route = relationPathToSvgPath(element.relationPath, { width, height });
  const style = GLOBAL_PRESENTATION_SETTINGS.arrow;
  const color = escapeXml(style.color);
  const marker = style.marker;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="${markerId}" viewBox="${marker.viewBox}" refX="${marker.refX}" refY="${marker.refY}" markerWidth="${marker.width}" markerHeight="${marker.height}" orient="auto-start-reverse"><path d="${marker.path}" fill="${color}"/></marker></defs><path d="${route}" fill="none" stroke="${color}" stroke-width="${style.strokeWidth}" stroke-linecap="${style.strokeLinecap}" stroke-linejoin="${style.strokeLinejoin}" marker-end="url(#${markerId})"/></svg>`;
}

async function createArrowPreview(layerFile: string, output: string): Promise<void> {
  const checker = checkerboardSvg(640, 360);
  const rendered = await sharp(layerFile).resize(608, 328, { fit: "contain" }).png().toBuffer();
  await sharp(Buffer.from(checker))
    .composite([{ input: rendered, gravity: "centre" }])
    .png()
    .toFile(output);
}

export async function rebuildGeneratedImage(
  structure: StructureDocument,
  background: string,
  layersDir: string,
  output: string,
): Promise<void> {
  const overlays: OverlayOptions[] = structure.elements.map((element) => {
    const input = path.join(layersDir, `${element.id}.png`);
    if (element.kind === "arrow") return { input, left: 0, top: 0 };
    const pixels = normalizedBoxToPixels(element.box, structure.canvas);
    return { input, left: pixels.left, top: pixels.top };
  });
  await sharp(background).composite(overlays).png().toFile(output);
}

export async function createContactSheet(
  structure: StructureDocument,
  layersDir: string,
  output: string,
): Promise<void> {
  const columns = Math.min(4, Math.max(1, structure.elements.length));
  const tileWidth = 400;
  const tileHeight = 260;
  const rows = Math.max(1, Math.ceil(structure.elements.length / columns));
  const width = columns * tileWidth;
  const height = rows * tileHeight;
  const base = sharp(Buffer.from(checkerboardSvg(width, height)));
  const overlays: OverlayOptions[] = [];

  for (const [index, element] of structure.elements.entries()) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const thumbnail = await sharp(path.join(layersDir, `${element.id}.png`))
      .resize(tileWidth - 32, tileHeight - 60, { fit: "contain" })
      .png()
      .toBuffer();
    const metadata = await sharp(thumbnail).metadata();
    overlays.push({
      input: thumbnail,
      left: column * tileWidth + Math.floor((tileWidth - (metadata.width ?? 0)) / 2),
      top: row * tileHeight + 12 + Math.floor((tileHeight - 60 - (metadata.height ?? 0)) / 2),
    });
    const label = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${tileWidth}" height="44"><rect width="100%" height="100%" fill="#111827"/><text x="16" y="29" font-family="Noto Sans JP, sans-serif" font-weight="700" font-size="18" fill="#f9f9f9">${escapeXml(element.id)} · ${escapeXml(element.kind)}</text></svg>`,
    );
    overlays.push({ input: label, left: column * tileWidth, top: row * tileHeight + tileHeight - 44 });
  }
  await base.composite(overlays).png().toFile(output);
}

function checkerboardSvg(width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="c" width="32" height="32" patternUnits="userSpaceOnUse"><rect width="32" height="32" fill="#d1d5db"/><rect width="16" height="16" fill="#f3f4f6"/><rect x="16" y="16" width="16" height="16" fill="#f3f4f6"/></pattern></defs><rect width="100%" height="100%" fill="url(#c)"/></svg>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
