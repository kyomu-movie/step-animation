import {existsSync} from "node:fs";
import {resolve} from "node:path";
import {
  pathsForProject,
  type ProjectPaths as CoreProjectPaths,
} from "../core/paths";

export type ProjectPaths = CoreProjectPaths & {
  projectDir: string;
  structureDir: string;
  structureJson: string;
  animationJson: string;
  intermediateVideo: string;
};

export const resolveProjectPaths = (
  projectId: string,
  rootDir = process.cwd(),
): ProjectPaths => {
  const core = pathsForProject(rootDir, projectId);

  return {
    ...core,
    projectDir: core.projectRoot,
    structureDir: core.privateDir,
    structureJson: core.structure,
    animationJson: core.animation,
    intermediateVideo: resolve(core.projectRoot, `${projectId}_intermediate.mov`),
  };
};

export const assertRenderInputsExist = (
  paths: ProjectPaths,
  rootDir = process.cwd(),
): void => {
  const required = [
    paths.structureJson,
    paths.animationJson,
    paths.generatedImage,
    paths.background,
  ];
  const missing = required.filter((path) => !existsSync(path));
  if (missing.length > 0) {
    throw new Error(`Missing render input(s):\n${missing.join("\n")}`);
  }
};
