import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256 } from "../src/core/hash.js";
import { readJsonFile } from "../src/core/json.js";
import { resolveProjectPaths, type ProjectPaths } from "../src/core/paths.js";
import { parseAnimation, parseStructure } from "../src/core/schema.js";
import { loadProjectState } from "../src/core/state.js";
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
} from "./prepare-review.js";

const TARGET_REPOSITORY = "kyomu-movie/step-animation";
const TARGET_REPOSITORY_URL = "https://github.com/kyomu-movie/step-animation.git";
const CANONICAL_MAIN_REF = "refs/remotes/codex-review/main";

export interface OpenReviewPrOptions {
  workspaceRoot: string;
  project: string;
  githubLogin?: string;
}

export interface OpenReviewPrResult {
  projectId: string;
  branch: string;
  url: string;
  committed: boolean;
}

export async function openReviewPr(options: OpenReviewPrOptions): Promise<OpenReviewPrResult> {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const paths = await resolveProjectPaths(workspaceRoot, options.project);
  const githubLogin = options.githubLogin ?? resolveGithubLogin();
  assertGithubLogin(githubLogin);

  const state = await loadProjectState(paths.projectState);
  if (state.status !== "review" || state.stage !== "owner_review_pending") {
    throw new Error("Run codex:prepare-review after the four current approvals before opening a PR");
  }
  assertAllApprovalsCurrent(state, await currentGateHashes(paths));

  const reviewKey = `${paths.projectId}-${githubLogin}`;
  const reviewDirectory = path.join(workspaceRoot, "review-packages", reviewKey);
  const expectedRelativePaths = [
    `review-packages/${reviewKey}/${paths.projectId}.mp4`,
    `review-packages/${reviewKey}/animation-summary.json`,
    `review-packages/${reviewKey}/review-request.md`,
    `learning_rule/approved/${reviewKey}.md`,
    `learning_rule/successes/${reviewKey}.json`,
  ];
  await validateReviewFiles(
    workspaceRoot,
    reviewDirectory,
    expectedRelativePaths,
    paths,
    githubLogin,
    reviewKey,
  );

  runGit(workspaceRoot, ["rev-parse", "--show-toplevel"]);
  const stagedBefore = gitLines(workspaceRoot, ["diff", "--cached", "--name-only"]);
  if (stagedBefore.length > 0) {
    throw new Error("The Git index already contains staged changes; commit or unstage them first");
  }
  requireGitLfs(workspaceRoot);

  const branch = `review/${paths.projectId}-${githubLogin}`;
  const remoteMainRef = fetchCanonicalMain(workspaceRoot);
  assertLocalMainMatchesRemote(workspaceRoot, remoteMainRef);
  switchToReviewBranch(workspaceRoot, branch, remoteMainRef, expectedRelativePaths);
  const amendingExistingReview = readCommitCount(workspaceRoot, remoteMainRef, "HEAD") === 1;
  runGit(workspaceRoot, ["add", "--", ...expectedRelativePaths]);
  const staged = gitLines(workspaceRoot, ["diff", "--cached", "--name-only"]);
  const expected = new Set(expectedRelativePaths.map(normalizeGitPath));
  const unexpected = staged.filter((file) => !expected.has(normalizeGitPath(file)));
  if (unexpected.length > 0) {
    throw new Error(`Refusing to commit unrelated staged files: ${unexpected.join(", ")}`);
  }
  const missing = expectedRelativePaths.filter(
    (file) => !staged.map(normalizeGitPath).includes(normalizeGitPath(file)) && !isTracked(workspaceRoot, file),
  );
  if (missing.length > 0) throw new Error(`Review files were not staged or tracked: ${missing.join(", ")}`);
  assertLfsPointer(workspaceRoot, expectedRelativePaths[0]);

  let committed = false;
  if (staged.length > 0) {
    runGit(
      workspaceRoot,
      amendingExistingReview
        ? ["commit", "--amend", "--no-edit"]
        : ["commit", "-m", `review: ${paths.projectId} by @${githubLogin}`],
    );
    committed = true;
  }

  assertReviewBranchIsSafe(workspaceRoot, remoteMainRef, expectedRelativePaths);

  const { remote, head } = pushReviewBranch(
    workspaceRoot,
    branch,
    githubLogin,
    committed && amendingExistingReview,
  );
  const existing = findPullRequest(workspaceRoot, branch);
  let url: string;
  if (existing) {
    if (existing.isDraft) {
      run("gh", ["pr", "ready", String(existing.number), "--repo", TARGET_REPOSITORY], workspaceRoot);
    }
    url = existing.url;
  } else {
    const result = run(
      "gh",
      [
        "pr",
        "create",
        "--repo",
        TARGET_REPOSITORY,
        "--base",
        "main",
        "--head",
        head,
        "--title",
        `Review step animation ${paths.projectId} (@${githubLogin})`,
        "--body-file",
        path.join(reviewDirectory, "review-request.md"),
      ],
      workspaceRoot,
    );
    url = result.stdout.trim().split(/\r?\n/).find((line) => /^https:\/\//.test(line)) ?? "";
    if (!url) throw new Error(`GitHub did not return a Pull Request URL after pushing to ${remote}`);
  }
  return { projectId: paths.projectId, branch, url, committed };
}

async function validateReviewFiles(
  workspaceRoot: string,
  reviewDirectory: string,
  expectedRelativePaths: string[],
  paths: ProjectPaths,
  githubLogin: string,
  reviewKey: string,
): Promise<void> {
  const entries = await readdir(reviewDirectory, { withFileTypes: true });
  const expectedReviewNames = new Set(expectedRelativePaths.slice(0, 3).map((file) => path.basename(file)));
  const unexpected = entries.filter((entry) => !entry.isFile() || !expectedReviewNames.has(entry.name));
  if (unexpected.length > 0) {
    throw new Error(`Unexpected public review artifact: ${unexpected.map((entry) => entry.name).join(", ")}`);
  }
  const successPath = path.join(workspaceRoot, "learning_rule", "successes", `${reviewKey}.json`);
  const [publicVideo, localVideo, summaryBytes, request, publishedRule, localRule, successBytes] = await Promise.all([
    readFile(path.join(reviewDirectory, `${paths.projectId}.mp4`)),
    readFile(paths.finalVideo),
    readFile(path.join(reviewDirectory, "animation-summary.json")),
    readFile(path.join(reviewDirectory, "review-request.md"), "utf8"),
    readFile(path.join(workspaceRoot, "learning_rule", "approved", `${reviewKey}.md`)),
    readFile(paths.ruleProposal),
    readFile(successPath),
  ]);
  if (!publicVideo.equals(localVideo)) throw new Error("The public MP4 differs from the approved final video");
  const expectedRule = Buffer.from(normalizeMarkdown(localRule.toString("utf8")), "utf8");
  if (!publishedRule.equals(expectedRule)) {
    throw new Error("The published rule differs from the approved local proposal");
  }

  const [structureValue, animationValue] = await Promise.all([
    readJsonFile(paths.structure),
    readJsonFile(paths.animation),
  ]);
  const expectedSummary = createAnimationSummary(
    parseStructure(structureValue),
    parseAnimation(animationValue),
  );
  if (!summaryBytes.equals(serializePublicJson(expectedSummary))) {
    throw new Error("animation-summary.json does not match the approved local animation");
  }
  const summary = JSON.parse(summaryBytes.toString("utf8")) as Record<string, unknown>;
  const serialized = JSON.stringify(summary).toLowerCase();
  for (const forbidden of ["label", "script", "sourceasset", "asset", "elementid", "path"]) {
    if (serialized.includes(`\"${forbidden}\"`)) {
      throw new Error(`animation-summary.json contains forbidden field: ${forbidden}`);
    }
  }
  const expectedRequest = createReviewRequest(
    paths.projectId,
    githubLogin,
    reviewKey,
    expectedSummary,
  );
  if (request !== expectedRequest) {
    throw new Error("review-request.md is not the sanitized request generated for this project");
  }

  const parsedSuccess = JSON.parse(successBytes.toString("utf8")) as unknown;
  if (typeof parsedSuccess !== "object" || parsedSuccess === null || Array.isArray(parsedSuccess)) {
    throw new Error("Success metadata must be a JSON object");
  }
  const success = parsedSuccess as Record<string, unknown>;
  const createdAt = success.createdAt;
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) {
    throw new Error("Success metadata has an invalid createdAt value");
  }
  const expectedSuccess = createSuccessMetadata({
    projectId: paths.projectId,
    githubLogin,
    createdAt,
    videoSha256: sha256(publicVideo),
    summarySha256: sha256(summaryBytes),
    ruleSha256: sha256(publishedRule),
  });
  if (!successBytes.equals(serializePublicJson(expectedSuccess))) {
    throw new Error("Success metadata is incomplete or does not match the approved artifacts");
  }
  assertNoPublicSecrets([
    { name: "proposed rule", content: publishedRule },
    { name: "review request", content: request },
    { name: "animation summary", content: summaryBytes },
    { name: "success metadata", content: successBytes },
  ]);
}

function fetchCanonicalMain(workspaceRoot: string): string {
  runGit(workspaceRoot, [
    "fetch",
    "--no-tags",
    "--force",
    TARGET_REPOSITORY_URL,
    `refs/heads/main:${CANONICAL_MAIN_REF}`,
  ]);
  runGit(workspaceRoot, ["rev-parse", "--verify", `${CANONICAL_MAIN_REF}^{commit}`]);
  return CANONICAL_MAIN_REF;
}

export function assertLocalMainMatchesRemote(workspaceRoot: string, remoteMainRef: string): void {
  const localMain = runGit(workspaceRoot, ["rev-parse", "--verify", "refs/heads/main^{commit}"]).stdout.trim();
  const remoteMain = runGit(workspaceRoot, ["rev-parse", "--verify", `${remoteMainRef}^{commit}`]).stdout.trim();
  if (localMain !== remoteMain) {
    throw new Error(
      "Local main differs from kyomu-movie/step-animation:main; update main before creating a review branch",
    );
  }
}

function switchToReviewBranch(
  workspaceRoot: string,
  branch: string,
  remoteMainRef: string,
  expectedPaths: string[],
): void {
  const current = runGit(workspaceRoot, ["branch", "--show-current"]).stdout.trim();
  if (current === branch) {
    assertReusableReviewBranch(workspaceRoot, remoteMainRef, `refs/heads/${branch}`, expectedPaths);
    return;
  }
  if (current !== "main") {
    throw new Error(`Create review branches from main, not ${current || "a detached HEAD"}`);
  }
  const exists = spawnGit(workspaceRoot, ["show-ref", "--verify", `refs/heads/${branch}`]).status === 0;
  if (exists) {
    assertReusableReviewBranch(workspaceRoot, remoteMainRef, `refs/heads/${branch}`, expectedPaths);
    runGit(workspaceRoot, ["switch", branch]);
  } else {
    runGit(workspaceRoot, ["switch", "-c", branch, remoteMainRef]);
  }
}

function assertReusableReviewBranch(
  workspaceRoot: string,
  remoteMainRef: string,
  branchRef: string,
  expectedPaths: string[],
): void {
  const ancestry = spawnGit(workspaceRoot, ["merge-base", "--is-ancestor", remoteMainRef, branchRef]);
  if (ancestry.status !== 0) {
    throw new Error("Existing review branch is not based on the current remote main");
  }
  const count = readCommitCount(workspaceRoot, remoteMainRef, branchRef);
  if (count === 0) return;
  if (count !== 1) throw new Error("Existing review branch contains reused or unrelated history");
  assertReviewBranchIsSafe(workspaceRoot, remoteMainRef, expectedPaths, branchRef);
}

export function assertReviewBranchIsSafe(
  workspaceRoot: string,
  remoteMainRef: string,
  expectedPaths: string[],
  headRef = "HEAD",
): void {
  const ancestry = spawnGit(workspaceRoot, ["merge-base", "--is-ancestor", remoteMainRef, headRef]);
  if (ancestry.status !== 0) {
    throw new Error("Remote main is not an ancestor of the review branch");
  }
  const commitCount = readCommitCount(workspaceRoot, remoteMainRef, headRef);
  if (commitCount !== 1) {
    throw new Error(`Review branch must contain exactly one review commit; found ${commitCount}`);
  }

  const range = `${remoteMainRef}...${headRef}`;
  const changed = gitNullList(workspaceRoot, [
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    range,
    "--",
  ]);
  const deleted = gitNullList(workspaceRoot, [
    "diff",
    "--no-renames",
    "--name-only",
    "--diff-filter=D",
    "-z",
    range,
    "--",
  ]);
  if (deleted.length > 0) {
    throw new Error(`Review PR may not delete files: ${deleted.join(", ")}`);
  }
  const expected = new Set(expectedPaths.map(normalizeGitPath));
  const actual = new Set(changed.map(normalizeGitPath));
  const unexpected = [...actual].filter((file) => !expected.has(file));
  const missing = [...expected].filter((file) => !actual.has(file));
  if (unexpected.length > 0 || missing.length > 0 || actual.size !== expected.size) {
    throw new Error(
      `Review PR diff must contain exactly the five approved paths` +
        `${unexpected.length ? `; unexpected: ${unexpected.join(", ")}` : ""}` +
        `${missing.length ? `; missing: ${missing.join(", ")}` : ""}`,
    );
  }
}

function readCommitCount(workspaceRoot: string, baseRef: string, headRef: string): number {
  const value = runGit(workspaceRoot, ["rev-list", "--count", `${baseRef}..${headRef}`]).stdout.trim();
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Git returned an invalid commit count");
  return count;
}

function requireGitLfs(workspaceRoot: string): void {
  runGit(workspaceRoot, ["lfs", "version"]);
}

function assertLfsPointer(workspaceRoot: string, videoPath: string): void {
  const attribute = runGit(workspaceRoot, ["check-attr", "filter", "--", videoPath]).stdout.trim();
  if (!attribute.endsWith(": lfs")) throw new Error("The review MP4 is not covered by Git LFS attributes");
  const blob = runGit(workspaceRoot, ["show", `:${normalizeGitPath(videoPath)}`]).stdout;
  if (!blob.startsWith("version https://git-lfs.github.com/spec/v1\n")) {
    throw new Error("The staged review MP4 is not a Git LFS pointer");
  }
}

function pushReviewBranch(
  workspaceRoot: string,
  branch: string,
  githubLogin: string,
  forceWithLease: boolean,
): { remote: string; head: string } {
  const originOwner = remoteOwner(runGit(workspaceRoot, ["remote", "get-url", "origin"]).stdout.trim());
  const pushOptions = forceWithLease ? ["--force-with-lease"] : [];
  const first = spawnGit(workspaceRoot, ["push", ...pushOptions, "--set-upstream", "origin", branch]);
  if (first.status === 0) {
    const owner = originOwner ?? githubLogin;
    return { remote: "origin", head: owner.toLowerCase() === "kyomu-movie" ? branch : `${owner}:${branch}` };
  }

  const remote = `contrib-${githubLogin.toLowerCase()}`;
  const remotes = gitLines(workspaceRoot, ["remote"]);
  if (!remotes.includes(remote)) {
    run(
      "gh",
      [
        "repo",
        "fork",
        TARGET_REPOSITORY,
        "--clone=false",
        "--remote",
        "--remote-name",
        remote,
      ],
      workspaceRoot,
    );
  }
  runGit(workspaceRoot, ["push", ...pushOptions, "--set-upstream", remote, branch]);
  return { remote, head: `${githubLogin}:${branch}` };
}

interface ExistingPullRequest {
  number: number;
  url: string;
  isDraft: boolean;
}

function findPullRequest(workspaceRoot: string, branch: string): ExistingPullRequest | undefined {
  const result = run(
    "gh",
    [
      "pr",
      "list",
      "--repo",
      TARGET_REPOSITORY,
      "--state",
      "open",
      "--head",
      branch,
      "--json",
      "number,url,isDraft",
      "--limit",
      "1",
    ],
    workspaceRoot,
  );
  const parsed = JSON.parse(result.stdout) as ExistingPullRequest[];
  return parsed[0];
}

function isTracked(workspaceRoot: string, relativePath: string): boolean {
  return spawnGit(workspaceRoot, ["ls-files", "--error-unmatch", "--", relativePath]).status === 0;
}

function remoteOwner(url: string): string | undefined {
  return url.match(/(?:github\.com[/:])([^/]+)\/step-animation(?:\.git)?$/i)?.[1];
}

function normalizeGitPath(value: string): string {
  return value.replaceAll("\\", "/");
}

function gitLines(workspaceRoot: string, args: string[]): string[] {
  return runGit(workspaceRoot, args).stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function gitNullList(workspaceRoot: string, args: string[]): string[] {
  return runGit(workspaceRoot, args).stdout.split("\0").map((line) => line.trim()).filter(Boolean);
}

function spawnGit(workspaceRoot: string, args: string[]): SpawnSyncReturns<string> {
  const safeDirectory = path.resolve(workspaceRoot).replaceAll("\\", "/");
  return spawnSync("git", ["-c", `safe.directory=${safeDirectory}`, ...args], {
    cwd: workspaceRoot,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: scopedGitEnvironment(workspaceRoot),
  });
}

function runGit(workspaceRoot: string, args: string[]): SpawnSyncReturns<string> {
  const result = spawnGit(workspaceRoot, args);
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr.trim() || result.stdout.trim());
    throw new Error(`git ${args[0] ?? ""} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

function run(command: string, args: string[], cwd: string): SpawnSyncReturns<string> {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: scopedGitEnvironment(cwd),
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr.trim() || result.stdout.trim());
    throw new Error(`${command} ${args[0] ?? ""} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

function scopedGitEnvironment(workspaceRoot: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  const configuredCount = Number.parseInt(environment.GIT_CONFIG_COUNT ?? "0", 10);
  const index = Number.isSafeInteger(configuredCount) && configuredCount >= 0 ? configuredCount : 0;
  environment.GIT_CONFIG_COUNT = String(index + 1);
  environment[`GIT_CONFIG_KEY_${index}`] = "safe.directory";
  environment[`GIT_CONFIG_VALUE_${index}`] = path.resolve(workspaceRoot).replaceAll("\\", "/");
  return environment;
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
  if (!project) throw new Error("Usage: npm run codex:open-pr -- <project-id>");
  return { project, workspaceRoot, ...(githubLogin ? { githubLogin } : {}) };
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  const result = await openReviewPr({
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
