import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { sha256 } from "../src/core/hash.js";
import {
  assertLocalMainMatchesRemote,
  assertReviewBranchIsSafe,
} from "../scripts/open-review-pr.js";
import {
  assertNoPublicSecrets,
  createReviewRequest,
  createSuccessMetadata,
  normalizeMarkdown,
  serializePublicJson,
  type AnimationSummary,
} from "../scripts/prepare-review.js";
import {
  assertMergedReviewArtifacts,
  parseLfsPointer,
  type MergedReviewArtifacts,
} from "../scripts/sync-approval.js";

const temporaryDirectories: string[] = [];
const REMOTE_MAIN = "refs/remotes/codex-review/main";
const GIT_TEST_TIMEOUT_MS = 30_000;
const EXPECTED_PATHS = [
  "review-packages/260722_01-member/260722_01.mp4",
  "review-packages/260722_01-member/animation-summary.json",
  "review-packages/260722_01-member/review-request.md",
  "learning_rule/approved/260722_01-member.md",
  "learning_rule/successes/260722_01-member.json",
];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("public secret scanning", () => {
  it("allows public review text without direct contact or credentials", () => {
    expect(() =>
      assertNoPublicSecrets([
        {
          name: "rule",
          content: "# Motion rule\n\nFade related labels together and draw arrows afterward.\nOwner: @kyomu-movie",
        },
      ]),
    ).not.toThrow();
  });

  it.each([
    ["private-key marker", "-----BEGIN PRIVATE KEY-----\nsecret"],
    ["private-key marker", "-----BEGIN ENCRYPTED PRIVATE KEY-----\nsecret"],
    ["GitHub token", `ghp_${"A".repeat(36)}`],
    ["GitHub token", `github_pat_${"A".repeat(82)}`],
    ["OpenAI API key", `sk-proj-${"A".repeat(48)}`],
    ["AWS access key", `AKIA${"A".repeat(16)}`],
    ["AWS secret access key", `aws_secret_access_key=${"a".repeat(40)}`],
    ["email address", "private.owner@example.com"],
  ])("rejects a %s without echoing it", (finding, secret) => {
    let message = "";
    try {
      assertNoPublicSecrets([{ name: "rule", content: secret }]);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(finding);
    expect(message).not.toContain(secret);
  });
});

describe("remote-main review branch policy", () => {
  it("accepts exactly one commit with exactly the five public paths", async () => {
    const repository = await createRepository();
    git(repository, ["switch", "-c", "review/260722_01-member", REMOTE_MAIN]);
    await writePaths(repository, EXPECTED_PATHS);
    commitAll(repository, "review package");

    const previous = process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
    process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
    try {
      expect(() =>
        assertReviewBranchIsSafe(repository, REMOTE_MAIN, EXPECTED_PATHS),
      ).not.toThrow();
    } finally {
      if (previous === undefined) delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
      else process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = previous;
    }
  }, GIT_TEST_TIMEOUT_MS);

  it("rejects an unrelated path in the complete remote-main diff", async () => {
    const repository = await createRepository();
    git(repository, ["switch", "-c", "review/260722_01-member", REMOTE_MAIN]);
    await writePaths(repository, [...EXPECTED_PATHS, "README.md"]);
    commitAll(repository, "unsafe review package");

    expect(() =>
      assertReviewBranchIsSafe(repository, REMOTE_MAIN, EXPECTED_PATHS),
    ).toThrow(/unexpected: README\.md/);
  }, GIT_TEST_TIMEOUT_MS);

  it("rejects reused branch history even when the resulting paths are allowed", async () => {
    const repository = await createRepository();
    git(repository, ["switch", "-c", "review/260722_01-member", REMOTE_MAIN]);
    await writePaths(repository, EXPECTED_PATHS);
    commitAll(repository, "first review commit");
    await writeFile(path.join(repository, ...EXPECTED_PATHS[2].split("/")), "updated\n", "utf8");
    commitAll(repository, "second review commit");

    expect(() =>
      assertReviewBranchIsSafe(repository, REMOTE_MAIN, EXPECTED_PATHS),
    ).toThrow(/exactly one review commit; found 2/);
  }, GIT_TEST_TIMEOUT_MS);

  it("accepts a corrected package when its single review commit is amended", async () => {
    const repository = await createRepository();
    git(repository, ["switch", "-c", "review/260722_01-member", REMOTE_MAIN]);
    await writePaths(repository, EXPECTED_PATHS);
    commitAll(repository, "review package");
    await writeFile(path.join(repository, ...EXPECTED_PATHS[2].split("/")), "corrected\n", "utf8");
    git(repository, ["add", "--", EXPECTED_PATHS[2]]);
    git(repository, ["commit", "--amend", "--no-edit"]);

    expect(() =>
      assertReviewBranchIsSafe(repository, REMOTE_MAIN, EXPECTED_PATHS),
    ).not.toThrow();
  }, GIT_TEST_TIMEOUT_MS);

  it("rejects a rename whose forbidden source would otherwise be hidden", async () => {
    const repository = await createRepository();
    git(repository, ["switch", "-c", "review/260722_01-member", REMOTE_MAIN]);
    const destination = EXPECTED_PATHS[0];
    await mkdir(path.dirname(path.join(repository, ...destination.split("/"))), { recursive: true });
    git(repository, ["mv", "base.txt", destination]);
    await writePaths(repository, EXPECTED_PATHS.slice(1));
    commitAll(repository, "renamed forbidden file into review package");

    expect(() =>
      assertReviewBranchIsSafe(repository, REMOTE_MAIN, EXPECTED_PATHS),
    ).toThrow(/delete files: base\.txt/);
  }, GIT_TEST_TIMEOUT_MS);

  it("rejects local main commits that are not on canonical remote main", async () => {
    const repository = await createRepository();
    await writeFile(path.join(repository, "local-only.txt"), "not on remote\n", "utf8");
    commitAll(repository, "local-only main commit");

    expect(() => assertLocalMainMatchesRemote(repository, REMOTE_MAIN)).toThrow(
      /Local main differs/,
    );
  }, GIT_TEST_TIMEOUT_MS);
});

describe("owner-merged artifact verification", () => {
  it("accepts exact LFS, video, summary, rule, and success hashes", () => {
    const fixture = mergedArtifactsFixture();
    expect(assertMergedReviewArtifacts(fixture.artifacts)).toEqual(fixture.success);
    expect(parseLfsPointer(fixture.artifacts.remoteVideoPointer)).toEqual({
      oid: sha256(fixture.artifacts.localFinalVideo),
      size: fixture.artifacts.localFinalVideo.byteLength,
    });
  });

  it("rejects a pointer that names a different final MP4", () => {
    const fixture = mergedArtifactsFixture();
    const tampered = {
      ...fixture.artifacts,
      remoteVideoPointer: lfsPointer("0".repeat(64), fixture.artifacts.localFinalVideo.byteLength),
    };
    expect(() => assertMergedReviewArtifacts(tampered)).toThrow(/does not identify/);
  });

  it("rejects a changed remote summary or rule", () => {
    const fixture = mergedArtifactsFixture();
    expect(() =>
      assertMergedReviewArtifacts({
        ...fixture.artifacts,
        remoteSummary: Buffer.concat([Buffer.from(fixture.artifacts.remoteSummary), Buffer.from(" ")]),
      }),
    ).toThrow(/summary differs/);
    expect(() =>
      assertMergedReviewArtifacts({
        ...fixture.artifacts,
        remoteRule: Buffer.from("# Different generic rule\n", "utf8"),
      }),
    ).toThrow(/rule does not exactly match/);
  });

  it("rejects a changed review request", () => {
    const fixture = mergedArtifactsFixture();
    expect(() =>
      assertMergedReviewArtifacts({
        ...fixture.artifacts,
        remoteRequest: Buffer.concat([
          Buffer.from(fixture.artifacts.remoteRequest),
          Buffer.from("hidden text"),
        ]),
      }),
    ).toThrow(/review request differs/);
  });

  it.each([
    ["missing final newline", (pointer: Buffer) => pointer.subarray(0, pointer.length - 1)],
    ["CRLF", (pointer: Buffer) => Buffer.from(pointer.toString("utf8").replaceAll("\n", "\r\n"))],
    ["leading-zero size", (pointer: Buffer) => Buffer.from(pointer.toString("utf8").replace(/size \d+/, "size 01"))],
    ["trailing line", (pointer: Buffer) => Buffer.concat([pointer, Buffer.from("extra\n")])],
  ])("rejects a noncanonical LFS pointer: %s", (_name, mutate) => {
    const fixture = mergedArtifactsFixture();
    expect(() => parseLfsPointer(mutate(Buffer.from(fixture.artifacts.remoteVideoPointer)))).toThrow(
      /canonical Git LFS pointer/,
    );
  });

  it("rejects a success record whose artifact hash was altered", () => {
    const fixture = mergedArtifactsFixture();
    const altered = structuredClone(fixture.success);
    altered.artifacts.summary.sha256 = "f".repeat(64);
    expect(() =>
      assertMergedReviewArtifacts({
        ...fixture.artifacts,
        remoteSuccess: serializePublicJson(altered),
      }),
    ).toThrow(/artifact hashes do not match/);
  });
});

async function createRepository(): Promise<string> {
  const repository = await mkdtemp(path.join(tmpdir(), "step-review-security-"));
  temporaryDirectories.push(repository);
  git(repository, ["init", "--initial-branch=main"]);
  git(repository, ["config", "user.name", "Review Test"]);
  git(repository, ["config", "user.email", "review-test@example.invalid"]);
  await writeFile(path.join(repository, "base.txt"), "base\n", "utf8");
  commitAll(repository, "base");
  const base = git(repository, ["rev-parse", "HEAD"]).trim();
  git(repository, ["update-ref", REMOTE_MAIN, base]);
  return repository;
}

async function writePaths(repository: string, paths: string[]): Promise<void> {
  for (const relativePath of paths) {
    const filePath = path.join(repository, ...relativePath.split("/"));
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${relativePath}\n`, "utf8");
  }
}

function commitAll(repository: string, message: string): void {
  git(repository, ["add", "--all"]);
  git(repository, ["commit", "-m", message]);
}

function git(repository: string, args: string[]): string {
  const safeDirectory = path.resolve(repository).replaceAll("\\", "/");
  return execFileSync("git", ["-c", `safe.directory=${safeDirectory}`, ...args], {
    cwd: repository,
    encoding: "utf8",
    windowsHide: true,
  });
}

function mergedArtifactsFixture(): {
  artifacts: MergedReviewArtifacts;
  success: ReturnType<typeof createSuccessMetadata>;
} {
  const projectId = "260722_01";
  const githubLogin = "member";
  const reviewKey = `${projectId}-${githubLogin}`;
  const localFinalVideo = Buffer.from("approved final mp4 bytes", "utf8");
  const localProposal = Buffer.from(
    "# Generic motion rule\n\nFade related labels together, then draw relation arrows.\n",
    "utf8",
  );
  const expectedSummary: AnimationSummary = {
    version: 1,
    timing: { completeAtMs: 10_000, holdUntilMs: 16_000 },
    totals: { items: 2, fade: 1, draw: 1 },
    sequence: [
      {
        item: 1,
        elementKind: "text",
        order: 0,
        delayMs: 0,
        durationMs: 500,
        motion: "fade",
      },
      {
        item: 2,
        elementKind: "arrow",
        order: 1,
        delayMs: 500,
        durationMs: 500,
        motion: "draw",
      },
    ],
  };
  const remoteSummary = serializePublicJson(expectedSummary);
  const remoteRule = Buffer.from(normalizeMarkdown(localProposal.toString("utf8")), "utf8");
  const remoteRequest = Buffer.from(
    createReviewRequest(projectId, githubLogin, reviewKey, expectedSummary),
    "utf8",
  );
  const success = createSuccessMetadata({
    projectId,
    githubLogin,
    createdAt: "2026-07-22T00:00:00.000Z",
    videoSha256: sha256(localFinalVideo),
    summarySha256: sha256(remoteSummary),
    ruleSha256: sha256(remoteRule),
  });
  return {
    success,
    artifacts: {
      projectId,
      githubLogin,
      localFinalVideo,
      localProposal,
      expectedSummary,
      remoteVideoPointer: lfsPointer(sha256(localFinalVideo), localFinalVideo.byteLength),
      remoteSummary,
      remoteRequest,
      remoteRule,
      remoteSuccess: serializePublicJson(success),
    },
  };
}

function lfsPointer(oid: string, size: number): Buffer {
  return Buffer.from(
    `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`,
    "utf8",
  );
}
