import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { readJsonFile, writeJsonFile } from "./json.js";

export const RULE_REPOSITORY = "kyomu-movie/step-animation";
export const RULE_REF = "main";
export const RULE_REMOTE_URL = "https://github.com/kyomu-movie/step-animation.git";

const CACHE_VERSION = 1;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;
const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

type RuleSyncSource = "remote" | "cache" | "offline-cache";

export interface RuleSnapshot {
  repository: typeof RULE_REPOSITORY;
  ref: typeof RULE_REF;
  commit: string;
  fetchedAt: string;
  checkedAt: string;
  source: RuleSyncSource;
}

export interface RuleSyncResult {
  status: "synced" | "cached" | "offline-cache";
  rulesDirectory: string;
  cacheRoot: string;
  snapshot: RuleSnapshot;
  plugin: {
    requiredVersion: string;
    installedVersion?: string;
  };
  message: string;
}

export interface RuleSyncOptions {
  cacheRoot?: string;
  remoteUrl?: string;
  installedPluginVersion?: string;
  now?: Date;
}

interface CachedRuleSnapshot {
  version: typeof CACHE_VERSION;
  repository: typeof RULE_REPOSITORY;
  ref: typeof RULE_REF;
  commit: string;
  fetchedAt: string;
  pluginVersion: string;
}

interface CacheLayout {
  root: string;
  gitDirectory: string;
  snapshotsDirectory: string;
  activeSnapshot: string;
}

export function defaultRuleCacheRoot(): string {
  const codexHome = process.env.CODEX_HOME || path.join(homedir(), ".codex");
  return path.join(codexHome, "step-animation", "rule-cache", "kyomu-movie-step-animation");
}

export async function syncApprovedRules(options: RuleSyncOptions = {}): Promise<RuleSyncResult> {
  const now = options.now ?? new Date();
  const cacheRoot = path.resolve(options.cacheRoot ?? defaultRuleCacheRoot());
  const remoteUrl = options.remoteUrl ?? RULE_REMOTE_URL;
  const layout = cacheLayout(cacheRoot);
  const cached = await loadCachedSnapshot(layout);

  let remoteCommit: string;
  try {
    remoteCommit = readRemoteMainCommit(remoteUrl);
  } catch (error) {
    if (cached) return toResult(cached, "offline-cache", now, layout, options.installedPluginVersion);
    throw new Error(
      `Could not check approved rules on ${RULE_REPOSITORY}:${RULE_REF}, and no local rule cache exists: ${errorMessage(error)}`,
    );
  }

  if (cached?.commit === remoteCommit) {
    return toResult(cached, "cache", now, layout, options.installedPluginVersion);
  }

  let refreshed: CachedRuleSnapshot;
  try {
    refreshed = await fetchRuleSnapshot(layout, remoteUrl, remoteCommit, now);
  } catch (error) {
    throw new Error(
      `Could not download the newer approved-rule snapshot from ${RULE_REPOSITORY}:${RULE_REF}: ${errorMessage(error)}`,
    );
  }
  return toResult(refreshed, "remote", now, layout, options.installedPluginVersion);
}

function cacheLayout(root: string): CacheLayout {
  return {
    root,
    gitDirectory: path.join(root, "source.git"),
    snapshotsDirectory: path.join(root, "snapshots"),
    activeSnapshot: path.join(root, "active.json"),
  };
}

async function loadCachedSnapshot(layout: CacheLayout): Promise<CachedRuleSnapshot | undefined> {
  if (!(await isFile(layout.activeSnapshot))) return undefined;
  const cached = parseCachedSnapshot(await readJsonFile(layout.activeSnapshot));
  const snapshotDirectory = path.join(layout.snapshotsDirectory, cached.commit);
  if (!(await isDirectory(path.join(snapshotDirectory, "approved")))) {
    throw new Error("The active approved-rule cache is incomplete");
  }
  if (!(await isDirectory(path.join(snapshotDirectory, "successes")))) {
    throw new Error("The active success-example cache is incomplete");
  }
  return cached;
}

function parseCachedSnapshot(value: unknown): CachedRuleSnapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("The approved-rule cache metadata must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== CACHE_VERSION) throw new Error("The approved-rule cache version is unsupported");
  if (raw.repository !== RULE_REPOSITORY || raw.ref !== RULE_REF) {
    throw new Error("The approved-rule cache does not identify the canonical main branch");
  }
  if (typeof raw.commit !== "string" || !COMMIT_PATTERN.test(raw.commit)) {
    throw new Error("The approved-rule cache has an invalid main commit");
  }
  if (typeof raw.fetchedAt !== "string" || Number.isNaN(Date.parse(raw.fetchedAt))) {
    throw new Error("The approved-rule cache has an invalid fetch time");
  }
  if (typeof raw.pluginVersion !== "string" || !PLUGIN_VERSION_PATTERN.test(raw.pluginVersion)) {
    throw new Error("The approved-rule cache has an invalid plugin version");
  }
  return {
    version: CACHE_VERSION,
    repository: RULE_REPOSITORY,
    ref: RULE_REF,
    commit: raw.commit.toLowerCase(),
    fetchedAt: raw.fetchedAt,
    pluginVersion: raw.pluginVersion,
  };
}

async function fetchRuleSnapshot(
  layout: CacheLayout,
  remoteUrl: string,
  commit: string,
  now: Date,
): Promise<CachedRuleSnapshot> {
  await ensureRuleRepository(layout, remoteUrl);
  runGit(["--git-dir", layout.gitDirectory, "fetch", "--depth=1", "--filter=blob:none", "origin", RULE_REF]);
  const fetchedCommit = runGit(["--git-dir", layout.gitDirectory, "rev-parse", "FETCH_HEAD"])
    .trim()
    .toLowerCase();
  if (fetchedCommit !== commit) throw new Error("Fetched main does not match the checked commit");

  const pluginVersion = readPluginVersion(layout.gitDirectory, commit);
  const files = listRuleFiles(layout.gitDirectory, commit);
  if (!files.some((file) => file.startsWith("learning_rule/approved/"))) {
    throw new Error("Canonical main does not contain any approved rule files");
  }

  await mkdir(layout.snapshotsDirectory, { recursive: true });
  const temporaryDirectory = await mkdtemp(path.join(layout.snapshotsDirectory, ".incoming-"));
  const metadata: CachedRuleSnapshot = {
    version: CACHE_VERSION,
    repository: RULE_REPOSITORY,
    ref: RULE_REF,
    commit,
    fetchedAt: now.toISOString(),
    pluginVersion,
  };

  try {
    await Promise.all([
      mkdir(path.join(temporaryDirectory, "approved"), { recursive: true }),
      mkdir(path.join(temporaryDirectory, "successes"), { recursive: true }),
    ]);
    for (const file of files) {
      const destination = safeSnapshotPath(temporaryDirectory, file);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, runGitBuffer(["--git-dir", layout.gitDirectory, "show", `${commit}:${file}`]));
    }
    await writeJsonFile(path.join(temporaryDirectory, "snapshot.json"), metadata);

    const destination = path.join(layout.snapshotsDirectory, commit);
    if (!(await isDirectory(destination))) await rename(temporaryDirectory, destination);
    else await rm(temporaryDirectory, { recursive: true, force: true });

    await writeJsonFile(layout.activeSnapshot, metadata);
    return metadata;
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
}

async function ensureRuleRepository(layout: CacheLayout, remoteUrl: string): Promise<void> {
  if (!(await isDirectory(layout.gitDirectory))) {
    await mkdir(layout.root, { recursive: true });
    runGit(["init", "--bare", layout.gitDirectory]);
    runGit(["--git-dir", layout.gitDirectory, "remote", "add", "origin", remoteUrl]);
    return;
  }

  const configuredRemote = runGit(["--git-dir", layout.gitDirectory, "remote", "get-url", "origin"]).trim();
  if (configuredRemote !== remoteUrl) {
    throw new Error("The approved-rule cache points to an unexpected remote repository");
  }
}

function readRemoteMainCommit(remoteUrl: string): string {
  const output = runGit(["ls-remote", remoteUrl, `refs/heads/${RULE_REF}`]);
  const commit = output.split(/\r?\n/).find(Boolean)?.split(/\s+/)[0]?.toLowerCase();
  if (!commit || !COMMIT_PATTERN.test(commit)) {
    throw new Error("GitHub did not return a valid main commit");
  }
  return commit;
}

function readPluginVersion(gitDirectory: string, commit: string): string {
  const raw = runGit([
    "--git-dir",
    gitDirectory,
    "show",
    `${commit}:plugins/step-animation/.codex-plugin/plugin.json`,
  ]);
  try {
    const value = JSON.parse(raw) as { version?: unknown };
    if (typeof value.version !== "string" || !PLUGIN_VERSION_PATTERN.test(value.version)) {
      throw new Error("version is missing or invalid");
    }
    return value.version;
  } catch (error) {
    throw new Error(`Canonical main has an invalid Step Animation plugin manifest: ${errorMessage(error)}`);
  }
}

function listRuleFiles(gitDirectory: string, commit: string): string[] {
  const output = runGit([
    "--git-dir",
    gitDirectory,
    "ls-tree",
    "-r",
    "--name-only",
    commit,
    "--",
    "learning_rule/approved",
    "learning_rule/successes",
  ]);
  return output
    .split(/\r?\n/)
    .map((file) => file.trim())
    .filter((file) => isAllowedRuleFile(file));
}

function isAllowedRuleFile(file: string): boolean {
  return (
    (file.startsWith("learning_rule/approved/") && file.endsWith(".md")) ||
    (file.startsWith("learning_rule/successes/") && file.endsWith(".json"))
  );
}

function safeSnapshotPath(root: string, file: string): string {
  const relative = file.replace(/^learning_rule\//, "");
  const destination = path.resolve(root, ...relative.split("/"));
  if (!destination.startsWith(`${path.resolve(root)}${path.sep}`)) {
    throw new Error("Rule cache path escapes its snapshot directory");
  }
  return destination;
}

function toResult(
  cached: CachedRuleSnapshot,
  source: RuleSyncSource,
  now: Date,
  layout: CacheLayout,
  installedPluginVersion: string | undefined,
): RuleSyncResult {
  if (installedPluginVersion !== undefined && isPluginUpdateRequired(installedPluginVersion, cached.pluginVersion)) {
    throw new Error(
      `Step Animation plugin ${cached.pluginVersion} is required before starting; installed version is ${installedPluginVersion}. Update the plugin, then open a new Codex task.`,
    );
  }
  const status = source === "remote" ? "synced" : source === "cache" ? "cached" : "offline-cache";
  const snapshot: RuleSnapshot = {
    repository: RULE_REPOSITORY,
    ref: RULE_REF,
    commit: cached.commit,
    fetchedAt: cached.fetchedAt,
    checkedAt: now.toISOString(),
    source,
  };
  const message =
    source === "remote"
      ? "Downloaded the current approved rules from main."
      : source === "cache"
        ? "Using the current approved-rule cache; no rule files were downloaded."
        : "Could not check main. Using the last approved-rule cache.";
  return {
    status,
    rulesDirectory: path.join(layout.snapshotsDirectory, cached.commit),
    cacheRoot: layout.root,
    snapshot,
    plugin: {
      requiredVersion: cached.pluginVersion,
      ...(installedPluginVersion ? { installedVersion: installedPluginVersion } : {}),
    },
    message,
  };
}

function runGit(args: string[]): string {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr.trim() || result.stdout.trim());
    throw new Error(`git ${args[0] ?? ""} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout;
}

function runGitBuffer(args: string[]): Buffer {
  const result = spawnSync("git", args, {
    encoding: "buffer",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error || result.status !== 0) {
    const stderr = result.stderr ? Buffer.from(result.stderr).toString("utf8").trim() : "";
    const stdout = result.stdout ? Buffer.from(result.stdout).toString("utf8").trim() : "";
    const detail = result.error?.message ?? (stderr || stdout);
    throw new Error(`git ${args[0] ?? ""} failed${detail ? `: ${detail}` : ""}`);
  }
  return Buffer.from(result.stdout ?? []);
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function isPluginUpdateRequired(installedVersion: string, requiredVersion: string): boolean {
  if (installedVersion === requiredVersion) return false;
  const installed = comparablePluginVersion(installedVersion);
  const required = comparablePluginVersion(requiredVersion);
  if (!installed || !required) return true;
  for (let index = 0; index < 3; index += 1) {
    if (installed.core[index] !== required.core[index]) return installed.core[index] < required.core[index];
  }
  // A historical plain-semver manifest does not require a cachebuster build.
  // A cachebuster build, however, is required exactly when main declares one.
  if (required.build === undefined) return false;
  return installed.build === undefined || installed.build < required.build;
}

function comparablePluginVersion(
  value: string,
): { core: [number, number, number]; build?: number } | undefined {
  const match = value.match(/^(\d+)\.(\d+)\.(\d+)(?:\+codex\.(\d+))?$/);
  if (!match) return undefined;
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const build = match[4] === undefined ? undefined : Number(match[4]);
  if (!core.every(Number.isSafeInteger) || (build !== undefined && !Number.isSafeInteger(build))) {
    return undefined;
  }
  return { core, ...(build === undefined ? {} : { build }) };
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}