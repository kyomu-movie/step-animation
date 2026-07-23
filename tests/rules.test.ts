import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createNewProject } from "../src/core/project.js";
import { syncApprovedRules } from "../src/core/rules.js";
import { loadProjectState } from "../src/core/state.js";

const temporaryDirectories: string[] = [];
const GIT_TEST_TIMEOUT_MS = 30_000;

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("approved-rule synchronization", () => {
  it("downloads main once, reuses its cache, and records the selected version", async () => {
    const fixture = await createRuleRemote();
    const first = await syncApprovedRules({
      cacheRoot: fixture.cacheRoot,
      remoteUrl: fixture.remote,
      now: new Date("2026-07-23T00:00:00.000Z"),
      installedPluginVersion: "0.1.0+codex.20260723000000",
    });
    expect(first.status).toBe("synced");
    expect(first.snapshot.source).toBe("remote");
    await expect(readFile(path.join(first.rulesDirectory, "approved", "visual.md"), "utf8")).resolves.toContain(
      "first main rule",
    );

    const second = await syncApprovedRules({
      cacheRoot: fixture.cacheRoot,
      remoteUrl: fixture.remote,
      now: new Date("2026-07-23T00:01:00.000Z"),
      installedPluginVersion: "0.1.0+codex.20260723000000",
    });
    expect(second.status).toBe("cached");
    expect(second.snapshot.commit).toBe(first.snapshot.commit);
    expect(second.snapshot.fetchedAt).toBe(first.snapshot.fetchedAt);
    expect(second.snapshot.checkedAt).not.toBe(first.snapshot.checkedAt);

    const project = await createNewProject({
      workspaceRoot: fixture.workspace,
      ruleSnapshot: second.snapshot,
      now: new Date("2026-07-23T00:01:00.000Z"),
    });
    const state = await loadProjectState(project.paths.projectState);
    expect(state.ruleSnapshot).toEqual(second.snapshot);
  }, GIT_TEST_TIMEOUT_MS);

  it("downloads a new snapshot only after owner-main changes", async () => {
    const fixture = await createRuleRemote();
    const first = await syncApprovedRules({ cacheRoot: fixture.cacheRoot, remoteUrl: fixture.remote });

    await writeFile(
      path.join(fixture.worktree, "learning_rule", "approved", "visual.md"),
      "# Rule\n\nsecond main rule\n",
      "utf8",
    );
    git(fixture.worktree, ["add", "learning_rule/approved/visual.md"]);
    git(fixture.worktree, ["commit", "-m", "owner: update approved rule"]);
    git(fixture.worktree, ["push", "origin", "main"]);

    const second = await syncApprovedRules({ cacheRoot: fixture.cacheRoot, remoteUrl: fixture.remote });
    expect(second.status).toBe("synced");
    expect(second.snapshot.commit).not.toBe(first.snapshot.commit);
    await expect(readFile(path.join(second.rulesDirectory, "approved", "visual.md"), "utf8")).resolves.toContain(
      "second main rule",
    );
  }, GIT_TEST_TIMEOUT_MS);

  it("requires a plugin update when main changes its plugin build", async () => {
    const fixture = await createRuleRemote();
    await syncApprovedRules({
      cacheRoot: fixture.cacheRoot,
      remoteUrl: fixture.remote,
      installedPluginVersion: "0.1.0+codex.20260723000000",
    });
    await writeFile(
      path.join(fixture.worktree, "plugins", "step-animation", ".codex-plugin", "plugin.json"),
      "{\n  \"name\": \"step-animation\",\n  \"version\": \"0.1.0+codex.20260723000001\"\n}\n",
      "utf8",
    );
    git(fixture.worktree, ["add", "plugins/step-animation/.codex-plugin/plugin.json"]);
    git(fixture.worktree, ["commit", "-m", "plugin: require new build"]);
    git(fixture.worktree, ["push", "origin", "main"]);

    await expect(
      syncApprovedRules({
        cacheRoot: fixture.cacheRoot,
        remoteUrl: fixture.remote,
        installedPluginVersion: "0.1.0+codex.20260723000000",
      }),
    ).rejects.toThrow(/plugin 0\.1\.0\+codex\.20260723000001 is required/);
  }, GIT_TEST_TIMEOUT_MS);

  it("allows a newer installed plugin to use the approved-rule cache", async () => {
    const fixture = await createRuleRemote();
    const result = await syncApprovedRules({
      cacheRoot: fixture.cacheRoot,
      remoteUrl: fixture.remote,
      installedPluginVersion: "0.1.0+codex.20260723000002",
    });

    expect(result.status).toBe("synced");
    expect(result.plugin.requiredVersion).toBe("0.1.0");
  }, GIT_TEST_TIMEOUT_MS);

  it("never reads a candidate branch as an active rule", async () => {
    const fixture = await createRuleRemote();
    const first = await syncApprovedRules({ cacheRoot: fixture.cacheRoot, remoteUrl: fixture.remote });

    git(fixture.worktree, ["switch", "-c", "candidate/only"]);
    await writeFile(
      path.join(fixture.worktree, "learning_rule", "approved", "visual.md"),
      "# Rule\n\ncandidate-only rule\n",
      "utf8",
    );
    git(fixture.worktree, ["add", "learning_rule/approved/visual.md"]);
    git(fixture.worktree, ["commit", "-m", "candidate rule"]);
    git(fixture.worktree, ["push", "origin", "candidate/only"]);

    const second = await syncApprovedRules({ cacheRoot: fixture.cacheRoot, remoteUrl: fixture.remote });
    expect(second.status).toBe("cached");
    expect(second.snapshot.commit).toBe(first.snapshot.commit);
    await expect(readFile(path.join(second.rulesDirectory, "approved", "visual.md"), "utf8")).resolves.toContain(
      "first main rule",
    );
  }, GIT_TEST_TIMEOUT_MS);

  it("uses the last approved cache when the remote cannot be reached", async () => {
    const fixture = await createRuleRemote();
    const first = await syncApprovedRules({ cacheRoot: fixture.cacheRoot, remoteUrl: fixture.remote });
    const offline = await syncApprovedRules({
      cacheRoot: fixture.cacheRoot,
      remoteUrl: path.join(fixture.root, "missing-remote.git"),
      now: new Date("2026-07-23T00:02:00.000Z"),
    });
    expect(offline.status).toBe("offline-cache");
    expect(offline.snapshot.commit).toBe(first.snapshot.commit);
    expect(offline.snapshot.source).toBe("offline-cache");
  }, GIT_TEST_TIMEOUT_MS);

  it("stops safely when no remote connection and no cache are available", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "step-rules-empty-"));
    temporaryDirectories.push(root);
    await expect(
      syncApprovedRules({
        cacheRoot: path.join(root, "cache"),
        remoteUrl: path.join(root, "missing-remote.git"),
      }),
    ).rejects.toThrow(/no local rule cache exists/);
  }, GIT_TEST_TIMEOUT_MS);
});

async function createRuleRemote(): Promise<{
  root: string;
  remote: string;
  worktree: string;
  workspace: string;
  cacheRoot: string;
}> {
  const root = await mkdtemp(path.join(tmpdir(), "step-rules-"));
  temporaryDirectories.push(root);
  const remote = path.join(root, "remote.git");
  const worktree = path.join(root, "owner");
  const workspace = path.join(root, "workspace");
  const cacheRoot = path.join(root, "cache");
  git(root, ["init", "--bare", remote]);
  git(root, ["clone", remote, worktree]);
  git(worktree, ["switch", "-c", "main"]);
  git(worktree, ["config", "user.name", "Owner"]);
  git(worktree, ["config", "user.email", "owner@example.invalid"]);
  await mkdir(path.join(worktree, "learning_rule", "approved"), { recursive: true });
  await mkdir(path.join(worktree, "learning_rule", "successes"), { recursive: true });
  await mkdir(path.join(worktree, "plugins", "step-animation", ".codex-plugin"), { recursive: true });
  await writeFile(
    path.join(worktree, "learning_rule", "approved", "visual.md"),
    "# Rule\n\nfirst main rule\n",
    "utf8",
  );
  await writeFile(
    path.join(worktree, "plugins", "step-animation", ".codex-plugin", "plugin.json"),
    "{\n  \"name\": \"step-animation\",\n  \"version\": \"0.1.0\"\n}\n",
    "utf8",
  );
  await writeFile(
    path.join(worktree, "learning_rule", "successes", "visual.json"),
    "{\n  \"version\": 1\n}\n",
    "utf8",
  );
  git(worktree, ["add", "learning_rule", "plugins"]);
  git(worktree, ["commit", "-m", "owner: approved baseline"]);
  git(worktree, ["push", "-u", "origin", "main"]);
  return { root, remote, worktree, workspace, cacheRoot };
}

function git(cwd: string, args: string[]): string {
  const safeDirectory = path.resolve(cwd).replaceAll("\\", "/");
  return execFileSync("git", ["-c", `safe.directory=${safeDirectory}`, ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
}