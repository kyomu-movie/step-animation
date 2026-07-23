import { stat } from "node:fs/promises";
import path from "node:path";
import { REQUIRED_BACKGROUND_ASSET } from "./schema.js";

export const PROJECT_ID_PATTERN = /^\d{6}_\d{2}$/;

export interface ProjectPaths {
  workspaceRoot: string;
  projectId: string;
  projectRoot: string;
  privateDir: string;
  projectState: string;
  imagePlan: string;
  structure: string;
  animation: string;
  foreground: string;
  imageReview: string;
  generatedImage: string;
  layersDir: string;
  previewsDir: string;
  contactSheet: string;
  ruleProposal: string;
  finalVideo: string;
  background: string;
}

export function pathsForProject(workspaceRoot: string, projectId: string): ProjectPaths {
  assertProjectId(projectId);
  const root = path.resolve(workspaceRoot);
  const projectRoot = path.join(root, "export", projectId);
  const privateDir = path.join(projectRoot, `${projectId}_構造`);
  return {
    workspaceRoot: root,
    projectId,
    projectRoot,
    privateDir,
    projectState: path.join(privateDir, "project.json"),
    imagePlan: path.join(privateDir, "image-plan.json"),
    structure: path.join(privateDir, "structure.json"),
    animation: path.join(privateDir, "animation.json"),
    foreground: path.join(privateDir, "foreground.png"),
    imageReview: path.join(privateDir, "image-review.png"),
    generatedImage: path.join(privateDir, "generated-image.png"),
    layersDir: path.join(privateDir, "layers"),
    previewsDir: path.join(privateDir, "previews"),
    contactSheet: path.join(privateDir, "contact-sheet.png"),
    ruleProposal: path.join(privateDir, "rule-proposal.md"),
    finalVideo: path.join(projectRoot, `${projectId}.mp4`),
    background: path.join(root, ...REQUIRED_BACKGROUND_ASSET.split("/")),
  };
}

export async function resolveProjectPaths(
  workspaceRoot: string,
  project: string,
): Promise<ProjectPaths> {
  if (PROJECT_ID_PATTERN.test(project)) return pathsForProject(workspaceRoot, project);

  const resolved = path.resolve(workspaceRoot, project);
  let directory = resolved;
  try {
    const details = await stat(resolved);
    if (details.isFile()) directory = path.dirname(resolved);
  } catch {
    // Resolve the shape below so callers receive a useful missing-file error later.
  }

  const base = path.basename(directory);
  const privateMatch = base.match(/^(\d{6}_\d{2})_構造$/);
  if (privateMatch) return pathsForProject(workspaceRoot, privateMatch[1]);
  if (PROJECT_ID_PATTERN.test(base)) return pathsForProject(workspaceRoot, base);

  throw new Error(`Project must be an ID like 260722_01 or a project directory: ${project}`);
}

export function assertProjectId(projectId: string): void {
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    throw new Error(`Invalid project ID: ${projectId}`);
  }
}

export function toPrivateRelative(paths: ProjectPaths, filePath: string): string {
  const relative = path.relative(paths.privateDir, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Private artifact is outside ${paths.privateDir}: ${filePath}`);
  }
  return relative.replaceAll(path.sep, "/");
}
