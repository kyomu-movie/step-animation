import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { writeJsonFile } from "./json.js";
import { pathsForProject, type ProjectPaths } from "./paths.js";
import { createEmptyAnimation, createEmptyImagePlan, createEmptyStructure } from "./schema.js";
import { createProjectState, saveProjectState } from "./state.js";
import type { RuleSnapshot } from "./rules.js";

export interface NewProjectOptions {
  workspaceRoot: string;
  sourceImage?: string;
  ruleSnapshot?: RuleSnapshot;
  now?: Date;
}

export interface NewProjectResult {
  id: string;
  paths: ProjectPaths;
}

export async function createNewProject(options: NewProjectOptions): Promise<NewProjectResult> {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const exportRoot = path.join(workspaceRoot, "export");
  await mkdir(exportRoot, { recursive: true });
  const prefix = formatTokyoProjectDate(options.now ?? new Date());

  let paths: ProjectPaths | undefined;
  for (let sequence = 1; sequence <= 99; sequence += 1) {
    const id = `${prefix}_${sequence.toString().padStart(2, "0")}`;
    const candidate = pathsForProject(workspaceRoot, id);
    try {
      await mkdir(candidate.projectRoot);
      paths = candidate;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  if (!paths) throw new Error(`No project number remains for ${prefix}`);

  await Promise.all([
    mkdir(paths.privateDir, { recursive: true }),
    mkdir(paths.layersDir, { recursive: true }),
    mkdir(paths.previewsDir, { recursive: true }),
  ]);

  const state = createProjectState(paths.projectId, options.now);
  if (options.ruleSnapshot) state.ruleSnapshot = options.ruleSnapshot;
  if (options.sourceImage) {
    const extension = normalizedImageExtension(options.sourceImage);
    const sourceName = `source-r01${extension}`;
    await copyFile(path.resolve(options.sourceImage), path.join(paths.privateDir, sourceName));
    state.sourceAsset = sourceName;
  }

  await Promise.all([
    saveProjectState(paths.projectState, state),
    writeJsonFile(paths.imagePlan, createEmptyImagePlan()),
    writeJsonFile(paths.structure, createEmptyStructure()),
    writeJsonFile(paths.animation, createEmptyAnimation()),
  ]);
  return { id: paths.projectId, paths };
}

export function formatTokyoProjectDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}${read("month")}${read("day")}`;
}

function normalizedImageExtension(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();
  if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
    throw new Error(`Unsupported source image extension: ${extension || "(none)"}`);
  }
  return extension;
}
