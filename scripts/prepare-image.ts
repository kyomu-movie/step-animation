import { copyFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parseCliArgs, requiredOption, stringOption } from "../src/core/cli.js";
import { hashEntries, hashFiles } from "../src/core/hash.js";
import { prepareImage } from "../src/core/image.js";
import { resolveProjectPaths } from "../src/core/paths.js";
import {
  beginProjectStep,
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
  const sourceOption = stringOption(args, "source");
  if (sourceOption) {
    const source = path.resolve(sourceOption);
    const extension = path.extname(source).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) {
      throw new Error(`Unsupported source image extension: ${extension}`);
    }
    const incomingHash = await hashEntries([{ name: "source", file: source }]);
    const currentSource =
      state.sourceAsset && path.basename(state.sourceAsset) === state.sourceAsset
        ? path.join(paths.privateDir, state.sourceAsset)
        : undefined;
    const comparableCurrentHash = currentSource
      ? await hashEntries([{ name: "source", file: currentSource }]).catch(() => undefined)
      : undefined;
    if (incomingHash !== comparableCurrentHash) {
      const sourceAsset = await nextSourceRevision(paths.privateDir, extension);
      const destination = path.join(paths.privateDir, sourceAsset);
      await copyFile(source, destination);
      state.sourceAsset = sourceAsset;
      await saveProjectState(paths.projectState, state);
    }
  }
  if (!state.sourceAsset || path.basename(state.sourceAsset) !== state.sourceAsset) {
    throw new Error("No safe private source image is configured; pass --source <image>");
  }
  const source = path.join(paths.privateDir, state.sourceAsset);
  const chroma = stringOption(args, "chroma");
  const inputHash = await hashEntries([
    { name: "source", file: source },
    { name: "background", file: paths.background },
    { name: "settings", value: { version: 1, chroma: chroma ?? "auto", width: 1920, height: 1080 } },
  ]);
  const currentOutputHash = await hashIfPresent(
    [paths.foreground, paths.imageReview],
    paths.privateDir,
  );
  const begin = beginProjectStep(state, "image_generating", inputHash, currentOutputHash);
  state = begin.state;
  if (begin.cached) {
    console.log(JSON.stringify({ ok: true, cached: true, message: "OK (unchanged)", project: paths.projectId }));
    return;
  }
  await saveProjectState(paths.projectState, state);

  try {
    const result = await prepareImage({
      input: source,
      background: paths.background,
      foregroundOutput: paths.foreground,
      imageReviewOutput: paths.imageReview,
      ...(chroma ? { chroma } : {}),
    });
    const outputHash = await hashFiles([paths.foreground, paths.imageReview], paths.privateDir);
    state = completeProjectStep(state, "image_generating", outputHash);
    await saveProjectState(paths.projectState, state);
    console.log(
      JSON.stringify({
        ok: true,
        cached: false,
        project: paths.projectId,
        stage: state.stage,
        reviewImage: paths.imageReview,
        foregroundMode: result.mode,
        ...(result.chroma ? { chroma: result.chroma } : {}),
      }),
    );
  } catch (error) {
    await saveProjectState(paths.projectState, failProjectStep(state, "image_generating", error));
    throw error;
  }
}

async function nextSourceRevision(privateDir: string, extension: string): Promise<string> {
  const files = await readdir(privateDir);
  const highest = files.reduce((maximum, file) => {
    const match = file.match(/^source-r(\d{2,})\.(?:png|jpe?g|webp)$/i);
    return match ? Math.max(maximum, Number.parseInt(match[1], 10)) : maximum;
  }, 0);
  return `source-r${String(highest + 1).padStart(2, "0")}${extension}`;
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
