import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/core/hash.js";
import { prepareImage } from "../src/core/image.js";
import {
  bundledFontFileForCodePoint,
  extractLayers,
  renderBundledTextLayer,
} from "../src/core/layers.js";
import type { DiagramElement, StructureDocument } from "../src/core/schema.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("image normalization", () => {
  it("turns a chroma background transparent and composites the exact background", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.png");
    const background = path.join(root, "background.png");
    const foreground = path.join(root, "foreground.png");
    const review = path.join(root, "review.png");
    await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ffffff" } })
      .composite([{ input: { create: { width: 40, height: 40, channels: 4, background: "#ff0000" } }, left: 30, top: 30 }])
      .png()
      .toFile(input);
    await sharp({ create: { width: 100, height: 100, channels: 3, background: "#112233" } })
      .png()
      .toFile(background);

    const result = await prepareImage({
      input,
      background,
      foregroundOutput: foreground,
      imageReviewOutput: review,
      width: 100,
      height: 100,
      chroma: "#ffffff",
      threshold: 8,
      feather: 0,
    });
    expect(result.mode).toBe("chroma");
    const foregroundRaw = await sharp(foreground).ensureAlpha().raw().toBuffer();
    expect(pixel(foregroundRaw, 100, 0, 0)[3]).toBe(0);
    expect(pixel(foregroundRaw, 100, 50, 50)).toEqual([255, 0, 0, 255]);
    const reviewRaw = await sharp(review).ensureAlpha().raw().toBuffer();
    expect(pixel(reviewRaw, 100, 0, 0).slice(0, 3)).toEqual([17, 34, 51]);
    expect(pixel(reviewRaw, 100, 50, 50).slice(0, 3)).toEqual([255, 0, 0]);
  });
});

describe("deterministic layers", () => {
  it("resolves and renders bundled Noto Sans JP without a system-font fallback", async () => {
    const root = await temporaryRoot();
    const blackFont = bundledFontFileForCodePoint("黒".codePointAt(0)!, 900);
    const boldFont = bundledFontFileForCodePoint("黒".codePointAt(0)!, 700);
    expect(blackFont).toMatch(/@fontsource[\\/]noto-sans-jp[\\/]files[\\/].*900-normal\.woff2$/);
    expect(boldFont).toMatch(/@fontsource[\\/]noto-sans-jp[\\/]files[\\/].*700-normal\.woff2$/);
    expect(blackFont).not.toBe(boldFont);
    const [blackFontBytes, boldFontBytes] = await Promise.all([
      readFile(blackFont),
      readFile(boldFont),
    ]);
    expect(sha256(blackFontBytes)).not.toBe(sha256(boldFontBytes));
    const blackElement: DiagramElement = {
      id: "title",
      label: "黒板の文字",
      kind: "text",
      box: { x: 0, y: 0, width: 300, height: 150 },
      textStyle: { fontWeight: 900, fontSize: 64, color: "#f9f9f9", align: "center" },
    };
    const boldElement: DiagramElement = {
      ...blackElement,
      id: "supporting",
      textStyle: {...blackElement.textStyle!, fontWeight: 700},
    };
    const blackFirst = path.join(root, "black-first.png");
    const blackSecond = path.join(root, "black-second.png");
    const bold = path.join(root, "bold.png");
    await Promise.all([
      renderBundledTextLayer(blackElement, 500, 160, blackFirst),
      renderBundledTextLayer(blackElement, 500, 160, blackSecond),
      renderBundledTextLayer(boldElement, 500, 160, bold),
    ]);
    const [blackFirstBytes, blackSecondBytes, boldBytes] = await Promise.all([
      readFile(blackFirst),
      readFile(blackSecond),
      readFile(bold),
    ]);
    expect(sha256(blackFirstBytes)).toBe(sha256(blackSecondBytes));
    expect(boldBytes.length).toBeGreaterThan(0);
    const [blackRaw, boldRaw] = await Promise.all([
      sharp(blackFirst).ensureAlpha().raw().toBuffer(),
      sharp(bold).ensureAlpha().raw().toBuffer(),
    ]);
    const alphaSum = (buffer: Buffer): number => {
      let sum = 0;
      for (let index = 3; index < buffer.length; index += 4) sum += buffer[index]!;
      return sum;
    };
    expect(alphaSum(blackRaw)).toBeGreaterThan(0);
    expect(alphaSum(boldRaw)).toBeGreaterThan(0);
    expect((await sharp(blackFirst).stats()).channels[3].max).toBeGreaterThan(0);
  }, 30_000);

  it("crops icons, builds arrow SVG/preview, and rebuilds the completed image/contact sheet", async () => {
    const root = await temporaryRoot();
    const background = path.join(root, "background.png");
    const foreground = path.join(root, "foreground.png");
    const layersDir = path.join(root, "layers");
    const previewsDir = path.join(root, "previews");
    const generatedImage = path.join(root, "generated-image.png");
    const contactSheet = path.join(root, "contact-sheet.png");
    await sharp({ create: { width: 1920, height: 1080, channels: 3, background: "#07130e" } })
      .png()
      .toFile(background);
    await sharp({ create: { width: 1920, height: 1080, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: { create: { width: 192, height: 108, channels: 4, background: "#CF6767" } }, left: 192, top: 108 }])
      .png()
      .toFile(foreground);
    const structure: StructureDocument = {
      version: 1,
      canvas: { width: 1920, height: 1080 },
      backgroundAsset: "items/黒板.png",
      diagramType: "flow",
      elements: [
        { id: "icon", label: "機材", kind: "icon", box: { x: 100, y: 100, width: 100, height: 100 } },
        {
          id: "title",
          label: "黒板",
          kind: "text",
          box: { x: 300, y: 100, width: 250, height: 120 },
          textStyle: { fontWeight: 900, fontSize: 64, color: "#f9f9f9", align: "center" },
        },
        {
          id: "arrow",
          label: "矢印",
          kind: "arrow",
          box: { x: 200, y: 130, width: 120, height: 60 },
          connectsTo: ["icon", "title"],
          relationPath: {
            strokeWidth: 8,
            color: "#CF6767",
            commands: [
              { type: "M", x: 200, y: 160 },
              { type: "Q", cx: 250, cy: 100, x: 310, y: 160 },
            ],
          },
        },
      ],
    };

    const result = await extractLayers({
      structure,
      foreground,
      background,
      layersDir,
      previewsDir,
      generatedImage,
      contactSheet,
    });
    expect(result.structure.elements.every((element) => element.asset === `layers/${element.id}.png`)).toBe(true);
    await Promise.all([
      access(path.join(layersDir, "icon.png")),
      access(path.join(layersDir, "title.png")),
      access(path.join(layersDir, "arrow.png")),
      access(path.join(layersDir, "arrow.svg")),
      access(path.join(previewsDir, "arrow.png")),
      access(generatedImage),
      access(contactSheet),
    ]);
    const arrowSvg = await readFile(path.join(layersDir, "arrow.svg"), "utf8");
    expect(arrowSvg).toContain("M 384 172.8 Q 480 108 595.2 172.8");
    expect(await sharp(generatedImage).metadata()).toMatchObject({ width: 1920, height: 1080 });
    const icon = await sharp(path.join(layersDir, "icon.png")).ensureAlpha().raw().toBuffer();
    expect(pixel(icon, 192, 96, 54).slice(0, 3)).toEqual([207, 103, 103]);
  }, 30_000);
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "step-layers-"));
  temporaryDirectories.push(root);
  return root;
}

function pixel(data: Buffer, width: number, x: number, y: number): [number, number, number, number] {
  const index = (y * width + x) * 4;
  return [data[index], data[index + 1], data[index + 2], data[index + 3]];
}
