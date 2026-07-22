import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { hashApprovalArtifact } from "../src/core/approval.js";
import { sha256 } from "../src/core/hash.js";
import { readJsonFile } from "../src/core/json.js";
import { assertProjectId, resolveProjectPaths, type ProjectPaths } from "../src/core/paths.js";
import {
  parseAnimation,
  parseStructure,
  type AnimationDocument,
  type ElementKind,
  type StructureDocument,
} from "../src/core/schema.js";
import {
  advanceApprovedGate,
  approvalIsCurrent,
  loadProjectState,
  saveProjectState,
  type ProjectState,
  type ReviewGate,
} from "../src/core/state.js";

const REVIEW_REPOSITORY = "kyomu-movie/step-animation";
const ALLOWED_REVIEW_FILES = new Set([
  "animation-summary.json",
  "review-request.md",
]);

const PUBLIC_SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  {
    name: "private-key marker",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/i,
  },
  {
    name: "GitHub token",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{40,255})\b/,
  },
  {
    name: "OpenAI API key",
    pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/,
  },
  {
    name: "AWS access key",
    pattern: /\b(?:AKIA|ASIA|AIDA|AROA|AIPA|ANPA|ANVA|ASCA)[A-Z0-9]{16}\b/,
  },
  {
    name: "AWS secret access key",
    pattern: /\baws_secret_access_key\b\s*[:=]\s*["']?[A-Za-z0-9/+]{40}={0,2}/i,
  },
  {
    name: "email address",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/i,
  },
];

export interface PrepareReviewOptions {
  workspaceRoot: string;
  project: string;
  githubLogin?: string;
  now?: Date;
}

export interface PrepareReviewResult {
  projectId: string;
  githubLogin: string;
  reviewKey: string;
  reviewDirectory: string;
  reviewFiles: string[];
  ruleFile: string;
  successFile: string;
  state: ProjectState;
}

export interface AnimationSummary {
  version: 1;
  timing: {
    completeAtMs: number;
    holdUntilMs: number;
  };
  totals: {
    items: number;
    fade: number;
    draw: number;
  };
  sequence: Array<{
    item: number;
    elementKind: ElementKind;
    order: number;
    delayMs: number;
    durationMs: number;
    motion: "fade" | "draw";
  }>;
}

export interface SuccessMetadata {
  version: 1;
  projectId: string;
  contributor: string;
  createdAt: string;
  repository: typeof REVIEW_REPOSITORY;
  reviewPackage: string;
  artifacts: {
    video: { path: string; sha256: string };
    summary: { path: string; sha256: string };
    rule: { path: string; sha256: string };
  };
}

export interface PublicTextEntry {
  name: string;
  content: string | Uint8Array;
}

export async function prepareReview(options: PrepareReviewOptions): Promise<PrepareReviewResult> {
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const paths = await resolveProjectPaths(workspaceRoot, options.project);
  const githubLogin = options.githubLogin ?? resolveGithubLogin();
  assertGithubLogin(githubLogin);

  const state = await loadProjectState(paths.projectState);
  if (state.status !== "review" || state.stage !== "rule_review") {
    throw new Error("Review preparation requires project.json at rule_review with status review");
  }

  const [structureValue, animationValue, proposal, gateHashes] = await Promise.all([
    readJsonFile(paths.structure),
    readJsonFile(paths.animation),
    readFile(paths.ruleProposal, "utf8"),
    currentGateHashes(paths),
  ]);
  const structure = parseStructure(structureValue);
  const animation = parseAnimation(animationValue);
  await assertFinalVideo(paths.finalVideo);
  assertAllApprovalsCurrent(state, gateHashes);
  assertGenericRule(proposal, structure, paths, state.sourceAsset);

  const reviewKey = `${paths.projectId}-${githubLogin}`;
  const reviewDirectory = path.join(workspaceRoot, "review-packages", reviewKey);
  const videoName = `${paths.projectId}.mp4`;
  const summary = createAnimationSummary(structure, animation);
  const videoFile = path.join(reviewDirectory, videoName);
  const summaryFile = path.join(reviewDirectory, "animation-summary.json");
  const requestFile = path.join(reviewDirectory, "review-request.md");
  const ruleFile = path.join(workspaceRoot, "learning_rule", "approved", `${reviewKey}.md`);
  const successFile = path.join(workspaceRoot, "learning_rule", "successes", `${reviewKey}.json`);
  const createdAt = (options.now ?? new Date()).toISOString();
  const request = createReviewRequest(paths.projectId, githubLogin, reviewKey, summary);
  const rule = normalizeMarkdown(proposal);
  const [videoBytes] = await Promise.all([readFile(paths.finalVideo)]);
  const summaryBytes = serializePublicJson(summary);
  const ruleBytes = Buffer.from(rule, "utf8");
  const success = createSuccessMetadata({
    projectId: paths.projectId,
    githubLogin,
    createdAt,
    videoSha256: sha256(videoBytes),
    summarySha256: sha256(summaryBytes),
    ruleSha256: sha256(ruleBytes),
  });
  const successBytes = serializePublicJson(success);
  assertNoPublicSecrets([
    { name: "proposed rule", content: ruleBytes },
    { name: "review request", content: request },
    { name: "animation summary", content: summaryBytes },
    { name: "success metadata", content: successBytes },
  ]);

  await assertNoUnexpectedReviewFiles(reviewDirectory, videoName);
  await Promise.all([
    mkdir(reviewDirectory, { recursive: true }),
    mkdir(path.join(workspaceRoot, "learning_rule", "approved"), { recursive: true }),
    mkdir(path.join(workspaceRoot, "learning_rule", "successes"), { recursive: true }),
  ]);
  await Promise.all([
    copyFile(paths.finalVideo, videoFile),
    writeFile(summaryFile, summaryBytes),
    writeFile(requestFile, request, "utf8"),
    writeFile(ruleFile, ruleBytes),
    writeFile(successFile, successBytes),
  ]);

  const nextState = advanceApprovedGate(state, "rule", gateHashes.rule, options.now);
  await saveProjectState(paths.projectState, nextState);
  return {
    projectId: paths.projectId,
    githubLogin,
    reviewKey,
    reviewDirectory,
    reviewFiles: [videoFile, summaryFile, requestFile],
    ruleFile,
    successFile,
    state: nextState,
  };
}

export async function currentGateHashes(
  paths: ProjectPaths,
): Promise<Record<ReviewGate, string>> {
  const [image, structure, video, rule] = await Promise.all([
    hashApprovalArtifact(paths, "image"),
    hashApprovalArtifact(paths, "structure"),
    hashApprovalArtifact(paths, "video"),
    hashApprovalArtifact(paths, "rule"),
  ]);
  return { image, structure, video, rule };
}

export function assertAllApprovalsCurrent(
  state: ProjectState,
  hashes: Record<ReviewGate, string>,
): void {
  for (const gate of ["image", "structure", "video", "rule"] as const) {
    if (!approvalIsCurrent(state, gate, hashes[gate])) {
      throw new Error(`${gate} approval is missing, stale, or for a different artifact revision`);
    }
  }
}

export function createAnimationSummary(
  structure: StructureDocument,
  animation: AnimationDocument,
): AnimationSummary {
  const kindById = new Map(structure.elements.map((element) => [element.id, element.kind]));
  const sequence = [...animation.items]
    .sort((left, right) => left.order - right.order || left.delayMs - right.delayMs)
    .map((entry, index) => {
      const elementKind = kindById.get(entry.elementId);
      if (!elementKind) throw new Error("Animation refers to an unknown structure element");
      return {
        item: index + 1,
        elementKind,
        order: entry.order,
        delayMs: entry.delayMs,
        durationMs: entry.durationMs,
        motion: entry.motion,
      };
    });
  return {
    version: 1,
    timing: {
      completeAtMs: animation.completeAtMs,
      holdUntilMs: animation.holdUntilMs,
    },
    totals: {
      items: sequence.length,
      fade: sequence.filter((entry) => entry.motion === "fade").length,
      draw: sequence.filter((entry) => entry.motion === "draw").length,
    },
    sequence,
  };
}

export function createSuccessMetadata(options: {
  projectId: string;
  githubLogin: string;
  createdAt: string;
  videoSha256: string;
  summarySha256: string;
  ruleSha256: string;
}): SuccessMetadata {
  assertProjectId(options.projectId);
  assertGithubLogin(options.githubLogin);
  const createdAt = new Date(options.createdAt);
  if (Number.isNaN(createdAt.valueOf()) || createdAt.toISOString() !== options.createdAt) {
    throw new Error("Success metadata createdAt must be a canonical ISO timestamp");
  }
  for (const [name, digest] of [
    ["video", options.videoSha256],
    ["summary", options.summarySha256],
    ["rule", options.ruleSha256],
  ] as const) {
    if (!/^[a-f0-9]{64}$/.test(digest)) {
      throw new Error(`Success metadata ${name} digest must be a lowercase SHA-256`);
    }
  }
  const reviewKey = `${options.projectId}-${options.githubLogin}`;
  return {
    version: 1,
    projectId: options.projectId,
    contributor: options.githubLogin,
    createdAt: options.createdAt,
    repository: REVIEW_REPOSITORY,
    reviewPackage: `review-packages/${reviewKey}`,
    artifacts: {
      video: {
        path: `review-packages/${reviewKey}/${options.projectId}.mp4`,
        sha256: options.videoSha256,
      },
      summary: {
        path: `review-packages/${reviewKey}/animation-summary.json`,
        sha256: options.summarySha256,
      },
      rule: {
        path: `learning_rule/approved/${reviewKey}.md`,
        sha256: options.ruleSha256,
      },
    },
  };
}

export function serializePublicJson(value: unknown): Buffer {
  const serialized = JSON.stringify(value, null, 2);
  if (serialized === undefined) {
    throw new Error("Public JSON value is not serializable");
  }
  return Buffer.from(`${serialized}\n`, "utf8");
}

export function assertNoPublicSecrets(entries: PublicTextEntry[]): void {
  for (const entry of entries) {
    const content =
      typeof entry.content === "string"
        ? entry.content
        : Buffer.from(entry.content).toString("utf8");
    const finding = PUBLIC_SECRET_PATTERNS.find(({ pattern }) => pattern.test(content));
    if (finding) {
      throw new Error(`Public ${entry.name} contains a ${finding.name}; remove it before review`);
    }
  }
}

export function resolveGithubLogin(): string {
  const result = spawnSync("gh", ["api", "user", "--jq", ".login"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? result.stderr.trim();
    throw new Error(`Could not read the authenticated GitHub login${detail ? `: ${detail}` : ""}`);
  }
  const login = result.stdout.trim();
  assertGithubLogin(login);
  return login;
}

export function assertGithubLogin(login: string): void {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(login)) {
    throw new Error(`Invalid GitHub login: ${login}`);
  }
}

function assertGenericRule(
  proposal: string,
  structure: StructureDocument,
  paths: ProjectPaths,
  sourceAsset?: string,
): void {
  const normalized = proposal.trim();
  if (normalized.length < 20) throw new Error("The proposed rule is too short to review");
  if (normalized.length > 4_000) throw new Error("The proposed rule must stay below 4,000 characters");
  if (/\[(?:TODO|PLACEHOLDER)[^\]]*\]/i.test(normalized)) {
    throw new Error("The proposed rule contains a placeholder");
  }
  const forbiddenFragments = [
    paths.projectId,
    "generated-image",
    "image-review",
    "contact-sheet",
    "_構造",
    "export/",
    "export\\",
    sourceAsset ?? "",
    ...structure.elements.map((element) => element.label.trim()).filter((label) => label.length >= 2),
  ].filter(Boolean);
  const normalizedLower = normalized.toLocaleLowerCase();
  const leaked = forbiddenFragments.find((fragment) =>
    normalizedLower.includes(fragment.toLocaleLowerCase()),
  );
  if (leaked) {
    throw new Error("The proposed rule contains project-specific or private content");
  }
  if (/[A-Za-z]:\\/.test(normalized)) {
    throw new Error("The proposed rule contains an absolute local path");
  }
}

async function assertFinalVideo(filePath: string): Promise<void> {
  const details = await stat(filePath);
  if (!details.isFile() || details.size < 1_024) {
    throw new Error("The final MP4 is missing or empty");
  }
}

async function assertNoUnexpectedReviewFiles(directory: string, videoName: string): Promise<void> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || (!ALLOWED_REVIEW_FILES.has(entry.name) && entry.name !== videoName)) {
        throw new Error(`Unexpected public review artifact: ${entry.name}`);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function createReviewRequest(
  projectId: string,
  githubLogin: string,
  reviewKey: string,
  summary: AnimationSummary,
): string {
  return `# Step animation review: ${projectId}

Contributor: @${githubLogin}

## Public artifacts

- Final MP4: \`review-packages/${reviewKey}/${projectId}.mp4\`
- Sanitized motion summary: \`review-packages/${reviewKey}/animation-summary.json\`
- Proposed generic rule: \`learning_rule/approved/${reviewKey}.md\`
- Success metadata: \`learning_rule/successes/${reviewKey}.json\`

## Motion facts

- Animated items: ${summary.totals.items}
- Fade / path draw: ${summary.totals.fade} / ${summary.totals.draw}
- Complete / hold-until: ${summary.timing.completeAtMs}ms / ${summary.timing.holdUntilMs}ms

## Owner checklist

- [ ] The video is suitable as a public success example.
- [ ] The motion summary contains no labels or source wording.
- [ ] The proposed rule is generic and reusable.
- [ ] The MP4 is stored through Git LFS.

Merging this ready-for-review PR into \`main\` activates the proposed rule. Closing it without merging rejects the proposal.
`;
}

export function normalizeMarkdown(value: string): string {
  return `${value.trim()}\n`;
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
  if (!project) throw new Error("Usage: npm run codex:prepare-review -- <project-id>");
  return { project, workspaceRoot, ...(githubLogin ? { githubLogin } : {}) };
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  const result = await prepareReview({
    workspaceRoot: cli.workspaceRoot,
    project: cli.project,
    githubLogin: cli.githubLogin,
  });
  process.stdout.write(
    `${JSON.stringify({
      projectId: result.projectId,
      githubLogin: result.githubLogin,
      reviewDirectory: result.reviewDirectory,
      stage: result.state.stage,
    })}\n`,
  );
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
