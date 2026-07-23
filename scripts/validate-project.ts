import path from "node:path";
import { stat } from "node:fs/promises";
import {
  advanceProjectApproval,
  approvalArtifactFiles,
  hashApprovalArtifact,
  recordProjectApproval,
} from "../src/core/approval.js";
import { parseCliArgs, booleanOption, requiredOption, stringOption } from "../src/core/cli.js";
import { hashEntries, hashFiles } from "../src/core/hash.js";
import { resolveProjectPaths } from "../src/core/paths.js";
import {
  beginProjectStep,
  approvalIsCurrent,
  completeProjectStep,
  failProjectStep,
  loadProjectState,
  saveProjectState,
  type ReviewGate,
} from "../src/core/state.js";
import { validateProjectDirectory } from "../src/core/validate.js";

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const workspaceRoot = path.resolve(stringOption(args, "root") ?? process.cwd());
  const paths = await resolveProjectPaths(workspaceRoot, requiredOption(args, "project"));
  const approve = parseGate(stringOption(args, "approve"));
  const advance = parseGate(stringOption(args, "advance-approved"));
  const ruleReady = booleanOption(args, "rule-ready");
  if ([approve !== undefined, advance !== undefined, ruleReady].filter(Boolean).length > 1) {
    throw new Error("Use only one of --approve, --advance-approved, or --rule-ready");
  }

  if (ruleReady) {
    const result = await markRuleReady(paths);
    console.log(JSON.stringify(result));
    return;
  }

  if (approve) {
    if (approve === "structure" || approve === "video" || approve === "rule") {
      const report = await validateProjectDirectory(paths, {
        final: approve === "video" || approve === "rule",
      });
      if (!report.ok) throw new Error(formatIssues(report.issues));
    }
    if (approve === "image") {
      await assertStepOutputCurrent(
        paths,
        "image_generating",
        await approvalArtifactFiles(paths, "image"),
      );
    }
    if (approve === "rule") {
      await assertStepOutputCurrent(paths, "rule_generating", [paths.ruleProposal]);
    }
    const result = await recordProjectApproval(paths, approve);
    console.log(
      JSON.stringify({
        ok: true,
        action: "approval-recorded",
        gate: approve,
        artifactHash: result.artifactHash,
        revision: result.state.revision,
        stage: result.state.stage,
      }),
    );
    return;
  }

  if (advance) {
    const result = await advanceProjectApproval(paths, advance);
    console.log(
      JSON.stringify({
        ok: true,
        action: "approval-advanced",
        gate: advance,
        artifactHash: result.artifactHash,
        revision: result.state.revision,
        stage: result.state.stage,
      }),
    );
    return;
  }

  const report = await validateProjectDirectory(paths, { final: booleanOption(args, "final") });
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}

async function assertStepOutputCurrent(
  paths: Awaited<ReturnType<typeof resolveProjectPaths>>,
  stage: "image_generating" | "rule_generating",
  files: string[],
): Promise<void> {
  const state = await loadProjectState(paths.projectState);
  const record = state.steps[stage];
  if (record?.status !== "ok") throw new Error(`${stage} has not completed successfully`);
  const currentHash = await hashFiles(files, paths.privateDir);
  if (record.outputHash !== currentHash) {
    throw new Error(`${stage} output changed after it was completed`);
  }
}

async function markRuleReady(
  paths: Awaited<ReturnType<typeof resolveProjectPaths>>,
): Promise<Record<string, unknown>> {
  let state = await loadProjectState(paths.projectState);
  try {
    const videoArtifactHash = await hashApprovalArtifact(paths, "video");
    if (!approvalIsCurrent(state, "video", videoArtifactHash)) {
      throw new Error("The current video artifact has not received an explicit video OK");
    }
    const details = await stat(paths.ruleProposal);
    if (!details.isFile() || details.size === 0) throw new Error("rule-proposal.md is empty");
    const inputHash = await hashEntries([
      { name: "rule-proposal.md", file: paths.ruleProposal },
      { name: "rule-generator", value: { version: 1, source: "chat-reviewed-proposal" } },
    ]);
    const outputHash = await hashFiles([paths.ruleProposal], paths.privateDir);
    const begin = beginProjectStep(state, "rule_generating", inputHash, outputHash);
    state = begin.state;
    if (begin.cached) {
      return { ok: true, cached: true, message: "OK (unchanged)", stage: state.stage };
    }
    await saveProjectState(paths.projectState, state);
    state = completeProjectStep(state, "rule_generating", outputHash);
    await saveProjectState(paths.projectState, state);
    return { ok: true, cached: false, stage: state.stage, proposal: paths.ruleProposal };
  } catch (error) {
    if (state.stage === "rule_generating") {
      await saveProjectState(paths.projectState, failProjectStep(state, "rule_generating", error));
    }
    throw error;
  }
}

function parseGate(value: string | undefined): ReviewGate | undefined {
  if (value === undefined) return undefined;
  if (value === "image" || value === "structure" || value === "video" || value === "rule") return value;
  throw new Error(`Review gate must be image, structure, video, or rule: ${value}`);
}

function formatIssues(issues: Array<{ path: string; message: string }>): string {
  return `Validation failed:\n${issues.map((issue) => `- ${issue.path}: ${issue.message}`).join("\n")}`;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
