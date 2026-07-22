import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256 } from "../src/core/hash.js";
import { readJsonFile } from "../src/core/json.js";
import { resolveProjectPaths } from "../src/core/paths.js";
import { parseAnimation, parseStructure } from "../src/core/schema.js";
import { loadProjectState, markRuleApplied, saveProjectState } from "../src/core/state.js";
import {
  assertAllApprovalsCurrent,
  assertGithubLogin,
  assertNoPublicSecrets,
  createAnimationSummary,
  createReviewRequest,
  createSuccessMetadata,
  currentGateHashes,
  normalizeMarkdown,
  resolveGithubLogin,
  serializePublicJson,
  type AnimationSummary,
  type SuccessMetadata,
} from "./prepare-review.js";

const TARGET_REPOSITORY = "kyomu-movie/step-animation";
const OWNER_LOGIN = "kyomu-movie";

export interface SyncApprovalOptions {
  workspaceRoot: string;
  project: string;
  githubLogin?: string;
  now?: Date;
}

export interface SyncApprovalResult {
  projectId: string;
  githubLogin: string;
  pullRequest: string;
  mergeCommit: string;
  stage: "rule_applied";
}

interface MergedPullRequest {
  number: number;
  url: string;
  isDraft: boolean;
  baseRefName: string;
  headRefName: string;
  mergedAt: string | null;
  mergedBy: { login: string } | null;
  mergeCommit: { oid: string } | null;
}

export async function syncApproval(options: SyncApprovalOptions): Promise<SyncApprovalResult> {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const paths = await resolveProjectPaths(workspaceRoot, options.project);
  const state = await loadProjectState(paths.projectState);
  if (state.status !== "review" || state.stage !== "owner_review_pending") {
    throw new Error("Project must be waiting for owner review before approval can be synchronized");
  }
  assertAllApprovalsCurrent(state, await currentGateHashes(paths));

  const githubLogin =
    options.githubLogin ?? (await inferContributorLogin(workspaceRoot, paths.projectId));
  assertGithubLogin(githubLogin);
  const reviewKey = `${paths.projectId}-${githubLogin}`;
  const branch = `review/${reviewKey}`;
  const merged = findOwnerMergedPullRequest(workspaceRoot, branch);

  const remoteVideoPath = `review-packages/${reviewKey}/${paths.projectId}.mp4`;
  const remoteSummaryPath = `review-packages/${reviewKey}/animation-summary.json`;
  const remoteRequestPath = `review-packages/${reviewKey}/review-request.md`;
  const remoteRulePath = `learning_rule/approved/${reviewKey}.md`;
  const remoteSuccessPath = `learning_rule/successes/${reviewKey}.json`;
  const [
    remoteVideoPointer,
    remoteSummary,
    remoteRequest,
    remoteRule,
    remoteSuccess,
    localFinalVideo,
    localProposal,
    structureValue,
    animationValue,
  ] = await Promise.all([
    readRemoteMainFile(workspaceRoot, remoteVideoPath),
    readRemoteMainFile(workspaceRoot, remoteSummaryPath),
    readRemoteMainFile(workspaceRoot, remoteRequestPath),
    readRemoteMainFile(workspaceRoot, remoteRulePath),
    readRemoteMainFile(workspaceRoot, remoteSuccessPath),
    readFile(paths.finalVideo),
    readFile(paths.ruleProposal),
    readJsonFile(paths.structure),
    readJsonFile(paths.animation),
  ]);
  assertMergedReviewArtifacts({
    projectId: paths.projectId,
    githubLogin,
    localFinalVideo,
    localProposal,
    expectedSummary: createAnimationSummary(
      parseStructure(structureValue),
      parseAnimation(animationValue),
    ),
    remoteVideoPointer,
    remoteSummary,
    remoteRequest,
    remoteRule,
    remoteSuccess,
  });

  const nextState = markRuleApplied(state, options.now);
  await saveProjectState(paths.projectState, nextState);
  return {
    projectId: paths.projectId,
    githubLogin,
    pullRequest: merged.url,
    mergeCommit: merged.mergeCommit!.oid,
    stage: "rule_applied",
  };
}

export interface LfsPointer {
  oid: string;
  size: number;
}

export interface MergedReviewArtifacts {
  projectId: string;
  githubLogin: string;
  localFinalVideo: Uint8Array;
  localProposal: Uint8Array;
  expectedSummary: AnimationSummary;
  remoteVideoPointer: Uint8Array;
  remoteSummary: Uint8Array;
  remoteRequest: Uint8Array;
  remoteRule: Uint8Array;
  remoteSuccess: Uint8Array;
}

export function parseLfsPointer(value: Uint8Array): LfsPointer {
  const match = Buffer.from(value)
    .toString("utf8")
    .match(
      /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (0|[1-9][0-9]*)\n$/,
    );
  if (!match) {
    throw new Error("The owner-merged MP4 is not a canonical Git LFS pointer");
  }
  const oid = match[1]!;
  const size = Number(match[2]);
  if (!Number.isSafeInteger(size)) {
    throw new Error("The owner-merged MP4 has an invalid Git LFS oid or size");
  }
  return { oid, size };
}

export function assertMergedReviewArtifacts(options: MergedReviewArtifacts): SuccessMetadata {
  const localVideo = Buffer.from(options.localFinalVideo);
  const expectedRule = Buffer.from(
    normalizeMarkdown(Buffer.from(options.localProposal).toString("utf8")),
    "utf8",
  );
  const expectedSummary = serializePublicJson(options.expectedSummary);
  const remoteSummary = Buffer.from(options.remoteSummary);
  const remoteRequest = Buffer.from(options.remoteRequest);
  const remoteRule = Buffer.from(options.remoteRule);
  const remoteSuccess = Buffer.from(options.remoteSuccess);
  if (!remoteSummary.equals(expectedSummary)) {
    throw new Error("The owner-merged animation summary differs from the approved local animation");
  }
  if (!remoteRule.equals(expectedRule)) {
    throw new Error("The owner-merged rule does not exactly match the locally approved proposal");
  }
  const reviewKey = `${options.projectId}-${options.githubLogin}`;
  const expectedRequest = Buffer.from(
    createReviewRequest(options.projectId, options.githubLogin, reviewKey, options.expectedSummary),
    "utf8",
  );
  if (!remoteRequest.equals(expectedRequest)) {
    throw new Error("The owner-merged review request differs from the sanitized approved request");
  }

  const pointer = parseLfsPointer(options.remoteVideoPointer);
  const localVideoSha256 = sha256(localVideo);
  if (pointer.oid !== localVideoSha256 || pointer.size !== localVideo.byteLength) {
    throw new Error("The owner-merged LFS pointer does not identify the approved local final MP4");
  }

  let parsedSuccess: unknown;
  try {
    parsedSuccess = JSON.parse(remoteSuccess.toString("utf8")) as unknown;
  } catch {
    throw new Error("The owner-merged success metadata is not valid JSON");
  }
  if (typeof parsedSuccess !== "object" || parsedSuccess === null || Array.isArray(parsedSuccess)) {
    throw new Error("The owner-merged success metadata must be a JSON object");
  }
  const success = parsedSuccess as Record<string, unknown>;
  const createdAt = success.createdAt;
  if (typeof createdAt !== "string") {
    throw new Error("The owner-merged success metadata has an invalid createdAt value");
  }
  const expectedSuccess = createSuccessMetadata({
    projectId: options.projectId,
    githubLogin: options.githubLogin,
    createdAt,
    videoSha256: localVideoSha256,
    summarySha256: sha256(remoteSummary),
    ruleSha256: sha256(remoteRule),
  });
  if (!remoteSuccess.equals(serializePublicJson(expectedSuccess))) {
    throw new Error("The owner-merged success metadata paths or artifact hashes do not match");
  }
  assertNoPublicSecrets([
    { name: "owner-merged rule", content: remoteRule },
    { name: "owner-merged animation summary", content: remoteSummary },
    { name: "owner-merged review request", content: remoteRequest },
    { name: "owner-merged success metadata", content: remoteSuccess },
  ]);
  return expectedSuccess;
}

async function inferContributorLogin(workspaceRoot: string, projectId: string): Promise<string> {
  const reviewRoot = path.join(workspaceRoot, "review-packages");
  let matches: string[] = [];
  try {
    const entries = await readdir(reviewRoot, { withFileTypes: true });
    matches = entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${projectId}-`))
      .map((entry) => entry.name.slice(projectId.length + 1))
      .filter(Boolean);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (matches.length === 1) return matches[0];
  const current = resolveGithubLogin();
  if (matches.length === 0 || matches.includes(current)) return current;
  throw new Error("More than one contributor matches this project; pass --github-login explicitly");
}

function findOwnerMergedPullRequest(workspaceRoot: string, branch: string): MergedPullRequest {
  const result = run(
    "gh",
    [
      "pr",
      "list",
      "--repo",
      TARGET_REPOSITORY,
      "--state",
      "merged",
      "--base",
      "main",
      "--head",
      branch,
      "--json",
      "number,url,isDraft,baseRefName,headRefName,mergedAt,mergedBy,mergeCommit",
      "--limit",
      "20",
    ],
    workspaceRoot,
  );
  const pullRequests = JSON.parse(result.stdout) as MergedPullRequest[];
  const merged = pullRequests.find(
    (pullRequest) =>
      pullRequest.mergedAt !== null &&
      pullRequest.baseRefName === "main" &&
      pullRequest.headRefName === branch &&
      pullRequest.mergedBy?.login.toLowerCase() === OWNER_LOGIN &&
      Boolean(pullRequest.mergeCommit?.oid),
  );
  if (merged) return merged;
  if (pullRequests.some((pullRequest) => pullRequest.mergedAt !== null)) {
    throw new Error(`A matching PR was merged, but not by @${OWNER_LOGIN}`);
  }
  throw new Error(`No owner-merged ready PR was found for ${branch}`);
}

function readRemoteMainFile(workspaceRoot: string, filePath: string): Promise<Buffer> {
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const result = run(
    "gh",
    [
      "api",
      `repos/${TARGET_REPOSITORY}/contents/${encodedPath}?ref=main`,
      "--jq",
      ".content",
    ],
    workspaceRoot,
  );
  const encoded = result.stdout.replace(/\s/g, "");
  if (!encoded) throw new Error(`GitHub returned no content for ${filePath} on main`);
  return Promise.resolve(Buffer.from(encoded, "base64"));
}

function run(command: string, args: string[], cwd: string): SpawnSyncReturns<string> {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr.trim() || result.stdout.trim());
    throw new Error(`${command} ${args[0] ?? ""} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

interface CliOptions {
  project: string;
  workspaceRoot: string;
  githubLogin?: string;
}

function parseCli(argv: string[]): CliOptions {
  let project: string | undefined;
  let workspaceRoot = process.cwd();
  let githubLogin: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--project" || token === "--root" || token === "--github-login") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`${token} requires a value`);
      if (token === "--project") project = value;
      if (token === "--root") workspaceRoot = value;
      if (token === "--github-login") githubLogin = value;
      index += 1;
    } else if (token.startsWith("--")) {
      throw new Error(`Unknown option: ${token}`);
    } else if (project === undefined) {
      project = token;
    } else {
      throw new Error(`Unexpected argument: ${token}`);
    }
  }
  if (!project) throw new Error("Usage: npm run codex:sync-approval -- <project-id>");
  return { project, workspaceRoot, ...(githubLogin ? { githubLogin } : {}) };
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  const result = await syncApproval({
    workspaceRoot: cli.workspaceRoot,
    project: cli.project,
    githubLogin: cli.githubLogin,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
