import path from "node:path";
import { hashApprovalArtifact } from "../src/core/approval.js";
import { parseCliArgs, requiredOption, stringOption } from "../src/core/cli.js";
import { hashFiles, stableStringify } from "../src/core/hash.js";
import {
  structureExtractionInputHash,
  structureExtractionOutputFiles,
} from "../src/core/integrity.js";
import { readJsonFile, writeJsonFile } from "../src/core/json.js";
import { attachCanonicalLayerAssets, extractLayers } from "../src/core/layers.js";
import { resolveProjectPaths } from "../src/core/paths.js";
import { parseStructure } from "../src/core/schema.js";
import {
  beginProjectStep,
  approvalIsCurrent,
  completeProjectStep,
  failProjectStep,
  loadProjectState,
  saveProjectState,
} from "../src/core/state.js";

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const workspaceRoot = path.resolve(stringOption(args, "root") ?? process.cwd());
  const paths = await resolveProjectPaths(workspaceRoot, requiredOption(args, "project"));
  let state = await loadProjectState(paths.projectState);
  const imageArtifactHash = await hashApprovalArtifact(paths, "image");
  if (!approvalIsCurrent(state, "image", imageArtifactHash)) {
    throw new Error("The current image artifact has not received an explicit image OK");
  }
  const original = parseStructure(await readJsonFile(paths.structure));
  const structure = attachCanonicalLayerAssets(original);
  const inputHash = await structureExtractionInputHash(paths, structure);
  const outputFiles = structureExtractionOutputFiles(paths, structure);
  const currentOutputHash = await hashIfPresent(outputFiles, paths.privateDir);
  const begin = beginProjectStep(state, "structure_extracting", inputHash, currentOutputHash);
  state = begin.state;
  if (begin.cached) {
    console.log(JSON.stringify({ ok: true, cached: true, message: "OK (unchanged)", project: paths.projectId }));
    return;
  }
  await saveProjectState(paths.projectState, state);

  try {
    if (stableStringify(original) !== stableStringify(structure)) {
      await writeJsonFile(paths.structure, structure);
    }
    const result = await extractLayers({
      structure,
      foreground: paths.foreground,
      background: paths.background,
      layersDir: paths.layersDir,
      previewsDir: paths.previewsDir,
      generatedImage: paths.generatedImage,
      contactSheet: paths.contactSheet,
    });
    const outputHash = await hashFiles(
      structureExtractionOutputFiles(paths, result.structure),
      paths.privateDir,
    );
    state = completeProjectStep(state, "structure_extracting", outputHash);
    await saveProjectState(paths.projectState, state);
    console.log(
      JSON.stringify({
        ok: true,
        cached: false,
        project: paths.projectId,
        stage: state.stage,
        generatedImage: paths.generatedImage,
        contactSheet: paths.contactSheet,
        layers: result.layerFiles.length,
      }),
    );
  } catch (error) {
    await saveProjectState(paths.projectState, failProjectStep(state, "structure_extracting", error));
    throw error;
  }
}

async function hashIfPresent(files: string[], relativeTo: string): Promise<string | undefined> {
  try {
    return await hashFiles(files, relativeTo);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
