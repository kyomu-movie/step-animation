import { hashFiles } from "./hash.js";
import { structureApprovalArtifactFiles } from "./integrity.js";
import type { ProjectPaths } from "./paths.js";
import {
  advanceApprovedGate,
  loadProjectState,
  recordApproval,
  saveProjectState,
  type ProjectState,
  type ReviewGate,
} from "./state.js";

export async function approvalArtifactFiles(
  paths: ProjectPaths,
  gate: ReviewGate,
): Promise<string[]> {
  switch (gate) {
    case "image":
      return [paths.foreground, paths.imageReview];
    case "structure":
      return structureApprovalArtifactFiles(paths);
    case "video":
      return [paths.finalVideo];
    case "rule":
      return [paths.ruleProposal];
  }
}

export async function hashApprovalArtifact(paths: ProjectPaths, gate: ReviewGate): Promise<string> {
  const relativeTo = gate === "video" ? paths.projectRoot : paths.privateDir;
  return hashFiles(await approvalArtifactFiles(paths, gate), relativeTo);
}

export async function recordProjectApproval(
  paths: ProjectPaths,
  gate: ReviewGate,
  options: { advance?: boolean; now?: Date } = {},
): Promise<{ state: ProjectState; artifactHash: string }> {
  const artifactHash = await hashApprovalArtifact(paths, gate);
  const current = await loadProjectState(paths.projectState);
  let state = recordApproval(current, gate, artifactHash, options.now);
  if (options.advance ?? gate !== "rule") {
    state = advanceApprovedGate(state, gate, artifactHash, options.now);
  }
  await saveProjectState(paths.projectState, state);
  return { state, artifactHash };
}

export async function advanceProjectApproval(
  paths: ProjectPaths,
  gate: ReviewGate,
  now?: Date,
): Promise<{ state: ProjectState; artifactHash: string }> {
  const artifactHash = await hashApprovalArtifact(paths, gate);
  const current = await loadProjectState(paths.projectState);
  const state = advanceApprovedGate(current, gate, artifactHash, now);
  await saveProjectState(paths.projectState, state);
  return { state, artifactHash };
}
