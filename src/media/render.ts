import {existsSync} from "node:fs";
import {mkdir} from "node:fs/promises";
import {resolve} from "node:path";
import {bundle} from "@remotion/bundler";
import {renderMedia, selectComposition} from "@remotion/renderer";
import {COMPOSITION_ID} from "../remotion/config";
import {hashApprovalArtifact} from "../core/approval";
import {hashEntries, hashFiles} from "../core/hash";
import {
  approvalIsCurrent,
  beginProjectStep,
  completeProjectStep,
  failProjectStep,
  loadProjectState,
  saveProjectState,
  type ProjectState,
} from "../core/state";
import {assertFixedVideoSpec, VIDEO_SPEC} from "./constants";
import {resolveRemotionBinaries} from "./binaries";
import {loadCompositionProps} from "./input";
import {assertRenderInputsExist, resolveProjectPaths, type ProjectPaths} from "./paths";
import {transcodeToDelivery} from "./transcode";
import {
  verifyFinal,
  verifyIntermediate,
  type VideoVerificationReport,
} from "./verify";

export type RenderProjectOptions = {
  projectId: string;
  rootDir?: string;
  concurrency?: number | `${number}%`;
};

export type RenderProjectResult = {
  ok: true;
  cached: boolean;
  projectId: string;
  inputHash: string;
  outputHash: string;
  paths: Pick<ProjectPaths, "structureDir" | "intermediateVideo" | "finalVideo">;
  verification: VideoVerificationReport;
  state: Pick<ProjectState, "status" | "stage" | "revision">;
};

const renderInputHash = (paths: ProjectPaths, structureArtifactHash: string): Promise<string> =>
  hashEntries([
    // This approval hash covers structure/animation, the completed image,
    // contact sheet, every canonical layer PNG, and arrow SVG/preview bytes.
    {name: "structure-approved-artifacts", value: structureArtifactHash},
    {name: "items/黒板.png", file: paths.background},
    {name: "render-settings", value: {version: 1, ...VIDEO_SPEC}},
  ]);

const outputHashIfPresent = async (paths: ProjectPaths): Promise<string | undefined> => {
  if (!existsSync(paths.finalVideo) || !existsSync(paths.intermediateVideo)) return undefined;
  return hashFiles([paths.finalVideo], paths.projectRoot);
};

const stateSummary = (
  state: ProjectState,
): Pick<ProjectState, "status" | "stage" | "revision"> => ({
  status: state.status,
  stage: state.stage,
  revision: state.revision,
});

export const renderProject = async (
  options: RenderProjectOptions,
): Promise<RenderProjectResult> => {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const paths = resolveProjectPaths(options.projectId, rootDir);
  let state = await loadProjectState(paths.projectState);
  let inputHash = "";
  try {
    assertRenderInputsExist(paths, rootDir);
    const structureHash = await hashApprovalArtifact(paths, "structure");
    if (!approvalIsCurrent(state, "structure", structureHash)) {
      throw new Error("Rendering requires a current structure OK approval.");
    }
    inputHash = await renderInputHash(paths, structureHash);
    const currentOutputHash = await outputHashIfPresent(paths);
    const existing = state.steps.rendering;
    const cacheCandidate =
      existing?.status === "ok" &&
      existing.inputHash === inputHash &&
      existing.outputHash === currentOutputHash;
    const retryIntermediateCandidate = shouldAttemptIntermediateReuse(
      state,
      inputHash,
      existsSync(paths.intermediateVideo),
    );
    if (
      !cacheCandidate &&
      !isRenderStartAllowed(state)
    ) {
      throw new Error("A new render may start only after structure OK advances to rendering.");
    }

    const begun = beginProjectStep(state, "rendering", inputHash, currentOutputHash);
    state = begun.state;
    const binaries = resolveRemotionBinaries(rootDir);
    if (begun.cached) {
      const verification = await import("./verify").then(({verifyVideoSet}) =>
        verifyVideoSet({
          ffprobe: binaries.ffprobe,
          ffmpeg: binaries.ffmpeg,
          intermediate: paths.intermediateVideo,
          final: paths.finalVideo,
        }),
      );
      return {
        ok: true,
        cached: true,
        projectId: paths.projectId,
        inputHash,
        outputHash: currentOutputHash!,
        paths: {
          structureDir: paths.structureDir,
          intermediateVideo: paths.intermediateVideo,
          finalVideo: paths.finalVideo,
        },
        verification,
        state: stateSummary(state),
      };
    }

    await saveProjectState(paths.projectState, state);
    await mkdir(paths.projectDir, {recursive: true});
    let intermediate = retryIntermediateCandidate
      ? await tryVerifyReusableIntermediate(() =>
          verifyIntermediate(
            binaries.ffprobe,
            binaries.ffmpeg,
            paths.intermediateVideo,
          ),
        )
      : undefined;
    if (!intermediate) {
      const props = await loadCompositionProps(paths, rootDir);
      const inputProps = props as unknown as Record<string, unknown>;
      const serveUrl = await bundle({
        entryPoint: resolve(rootDir, "src", "remotion", "index.ts"),
        outDir: resolve(rootDir, ".cache", "remotion-bundle"),
        enableCaching: true,
        publicDir: null,
      });
      const composition = await selectComposition({
        serveUrl,
        id: COMPOSITION_ID,
        inputProps,
        binariesDirectory: binaries.directory,
        logLevel: "warn",
      });
      assertFixedVideoSpec(composition);

      await renderMedia({
        serveUrl,
        composition,
        inputProps,
        outputLocation: paths.intermediateVideo,
        codec: VIDEO_SPEC.intermediate.codec,
        proResProfile: VIDEO_SPEC.intermediate.profile,
        pixelFormat: VIDEO_SPEC.intermediate.pixelFormat,
        imageFormat: "png",
        colorSpace: "bt709",
        muted: true,
        enforceAudioTrack: false,
        disallowParallelEncoding: true,
        overwrite: true,
        concurrency: options.concurrency,
        binariesDirectory: binaries.directory,
        logLevel: "warn",
      });

      intermediate = await verifyIntermediate(
        binaries.ffprobe,
        binaries.ffmpeg,
        paths.intermediateVideo,
      );
    }
    await transcodeToDelivery(binaries.ffmpeg, paths.intermediateVideo, paths.finalVideo);
    const final = await verifyFinal(binaries.ffprobe, binaries.ffmpeg, paths.finalVideo);
    const outputHash = await hashFiles([paths.finalVideo], paths.projectRoot);
    state = completeProjectStep(state, "rendering", outputHash);
    await saveProjectState(paths.projectState, state);

    return {
      ok: true,
      cached: false,
      projectId: paths.projectId,
      inputHash,
      outputHash,
      paths: {
        structureDir: paths.structureDir,
        intermediateVideo: paths.intermediateVideo,
        finalVideo: paths.finalVideo,
      },
      verification: {ok: true, intermediate, final},
      state: stateSummary(state),
    };
  } catch (error) {
    state = failProjectStep(state, "rendering", error);
    await saveProjectState(paths.projectState, state);
    throw error;
  }
};

export const isRenderStartAllowed = (state: Pick<ProjectState, "stage" | "status">): boolean =>
  state.stage === "rendering" &&
  (state.status === "processing" || state.status === "retry" || state.status === "failed");

export const shouldAttemptIntermediateReuse = (
  state: Pick<ProjectState, "stage" | "status" | "revision" | "steps" | "failure">,
  inputHash: string,
  intermediateExists: boolean,
): boolean => {
  const rendering = state.steps.rendering;
  return (
    intermediateExists &&
    state.stage === "rendering" &&
    state.status === "failed" &&
    state.failure?.stage === "rendering" &&
    rendering?.status === "failed" &&
    rendering.inputHash === inputHash &&
    rendering.revision === state.revision
  );
};

export const tryVerifyReusableIntermediate = async <T>(
  verify: () => Promise<T>,
): Promise<T | undefined> => {
  try {
    return await verify();
  } catch {
    return undefined;
  }
};
