import { access } from "node:fs/promises";
import path from "node:path";
import { hashEntries } from "./hash.js";
import { readJsonFile } from "./json.js";
import type { ProjectPaths } from "./paths.js";
import { parseStructure, type StructureDocument } from "./schema.js";

export const EXTRACTOR_INTEGRITY_VERSION = 3;

export function canonicalLayerArtifactFiles(
  paths: ProjectPaths,
  structure: StructureDocument,
): string[] {
  const files: string[] = [];
  for (const element of structure.elements) {
    files.push(path.join(paths.layersDir, `${element.id}.png`));
    if (element.kind === "arrow") {
      files.push(path.join(paths.layersDir, `${element.id}.svg`));
      files.push(path.join(paths.previewsDir, `${element.id}.png`));
    }
  }
  return files;
}

export function structureExtractionOutputFiles(
  paths: ProjectPaths,
  structure: StructureDocument,
): string[] {
  return [
    paths.structure,
    paths.generatedImage,
    paths.contactSheet,
    ...canonicalLayerArtifactFiles(paths, structure),
  ];
}

export async function structureApprovalArtifactFiles(paths: ProjectPaths): Promise<string[]> {
  const structure = parseStructure(await readJsonFile(paths.structure));
  return [paths.animation, ...structureExtractionOutputFiles(paths, structure)];
}

export async function structureExtractionInputHash(
  paths: ProjectPaths,
  structure: StructureDocument,
): Promise<string> {
  const planEntries = (await exists(paths.imagePlan))
    ? [{ name: "image-plan.json", file: paths.imagePlan }]
    : [];
  return hashEntries([
    ...planEntries,
    { name: "structure", value: structure },
    { name: "animation.json", file: paths.animation },
    { name: "foreground.png", file: paths.foreground },
    { name: "items/黒板.png", file: paths.background },
    {
      name: "extractor",
      value: { version: EXTRACTOR_INTEGRITY_VERSION, text: "bundled-noto-sans-jp" },
    },
  ]);
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
