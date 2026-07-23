import { isSha256 } from "./hash.js";
import { readJsonFile, writeJsonFile } from "./json.js";
import { RULE_REF, RULE_REPOSITORY, type RuleSnapshot } from "./rules.js";
import { PROJECT_ID_PATTERN } from "./paths.js";

export type WorkflowStatus = "processing" | "review" | "failed" | "retry";
export type ProcessingStage =
  | "image_generating"
  | "structure_extracting"
  | "rendering"
  | "rule_generating";
export type ReviewGate = "image" | "structure" | "video" | "rule";
export type ReviewStage = `${ReviewGate}_review`;
export type WorkflowStage =
  | ProcessingStage
  | ReviewStage
  | "owner_review_pending"
  | "rule_applied";
export type StepStatus = "processing" | "ok" | "failed" | "invalidated";

export interface StepRecord {
  status: StepStatus;
  inputHash: string;
  outputHash?: string;
  revision: number;
  updatedAt: string;
  error?: string;
}

export interface ApprovalRecord {
  artifactHash: string;
  revision: number;
  approvedAt: string;
}

export interface FailureRecord {
  stage: ProcessingStage;
  message: string;
  failedAt: string;
}

export interface ProjectState {
  version: 1;
  projectId: string;
  status: WorkflowStatus;
  stage: WorkflowStage;
  revision: number;
  createdAt: string;
  updatedAt: string;
  sourceAsset?: string;
  ruleSnapshot?: RuleSnapshot;
  steps: Partial<Record<ProcessingStage, StepRecord>>;
  approvals: Partial<Record<ReviewGate, ApprovalRecord>>;
  failure?: FailureRecord;
}

const PROCESSING_STAGES: ProcessingStage[] = [
  "image_generating",
  "structure_extracting",
  "rendering",
  "rule_generating",
];
const REVIEW_GATES: ReviewGate[] = ["image", "structure", "video", "rule"];
const REVIEW_STAGES: ReviewStage[] = [
  "image_review",
  "structure_review",
  "video_review",
  "rule_review",
];
const ALL_STAGES: WorkflowStage[] = [
  "image_generating",
  "image_review",
  "structure_extracting",
  "structure_review",
  "rendering",
  "video_review",
  "rule_generating",
  "rule_review",
  "owner_review_pending",
  "rule_applied",
];

const stageIndex = (stage: ProcessingStage): number => PROCESSING_STAGES.indexOf(stage);
const gateForStage = (stage: ProcessingStage): ReviewGate => REVIEW_GATES[stageIndex(stage)];
const reviewStageFor = (stage: ProcessingStage): ReviewStage => REVIEW_STAGES[stageIndex(stage)];
const processingStageForGate = (gate: ReviewGate): ProcessingStage =>
  PROCESSING_STAGES[REVIEW_GATES.indexOf(gate)];

export function createProjectState(projectId: string, now = new Date()): ProjectState {
  if (!PROJECT_ID_PATTERN.test(projectId)) throw new Error(`Invalid project ID: ${projectId}`);
  const timestamp = now.toISOString();
  return {
    version: 1,
    projectId,
    status: "processing",
    stage: "image_generating",
    revision: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    steps: {},
    approvals: {},
  };
}

export function parseProjectState(value: unknown): ProjectState {
  const issues: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("project.json must contain an object");
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) issues.push("version must be 1");
  if (typeof raw.projectId !== "string" || !PROJECT_ID_PATTERN.test(raw.projectId)) {
    issues.push("projectId must match yymmdd_xx");
  }
  if (!(["processing", "review", "failed", "retry"] as unknown[]).includes(raw.status)) {
    issues.push("status must be processing, review, failed, or retry");
  }
  if (!(ALL_STAGES as unknown[]).includes(raw.stage)) issues.push("stage is not recognized");
  if (typeof raw.revision !== "number" || !Number.isInteger(raw.revision) || raw.revision < 1) {
    issues.push("revision must be a positive integer");
  }
  if (typeof raw.createdAt !== "string" || Number.isNaN(Date.parse(raw.createdAt))) {
    issues.push("createdAt must be an ISO date");
  }
  if (typeof raw.updatedAt !== "string" || Number.isNaN(Date.parse(raw.updatedAt))) {
    issues.push("updatedAt must be an ISO date");
  }
  if (raw.sourceAsset !== undefined && typeof raw.sourceAsset !== "string") {
    issues.push("sourceAsset must be a string");
  }
  const ruleSnapshot = parseRuleSnapshot(raw.ruleSnapshot, issues);

  const steps = parseSteps(raw.steps, issues);
  const approvals = parseApprovals(raw.approvals, issues);
  let failure: FailureRecord | undefined;
  if (raw.failure !== undefined) {
    if (typeof raw.failure !== "object" || raw.failure === null || Array.isArray(raw.failure)) {
      issues.push("failure must be an object");
    } else {
      const item = raw.failure as Record<string, unknown>;
      if (!PROCESSING_STAGES.includes(item.stage as ProcessingStage)) issues.push("failure.stage is invalid");
      if (typeof item.message !== "string") issues.push("failure.message must be a string");
      if (typeof item.failedAt !== "string" || Number.isNaN(Date.parse(item.failedAt))) {
        issues.push("failure.failedAt must be an ISO date");
      }
      if (
        PROCESSING_STAGES.includes(item.stage as ProcessingStage) &&
        typeof item.message === "string" &&
        typeof item.failedAt === "string"
      ) {
        failure = item as unknown as FailureRecord;
      }
    }
  }

  if (issues.length > 0) throw new Error(`Invalid project.json:\n- ${issues.join("\n- ")}`);
  return {
    version: 1,
    projectId: raw.projectId as string,
    status: raw.status as WorkflowStatus,
    stage: raw.stage as WorkflowStage,
    revision: raw.revision as number,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
    ...(typeof raw.sourceAsset === "string" ? { sourceAsset: raw.sourceAsset } : {}),
    ...(ruleSnapshot ? { ruleSnapshot } : {}),
    steps,
    approvals,
    ...(failure ? { failure } : {}),
  };
}

function parseRuleSnapshot(value: unknown, issues: string[]): RuleSnapshot | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    issues.push("ruleSnapshot must be an object");
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (raw.repository !== RULE_REPOSITORY) issues.push("ruleSnapshot.repository is invalid");
  if (raw.ref !== RULE_REF) issues.push("ruleSnapshot.ref must be main");
  if (typeof raw.commit !== "string" || !/^[0-9a-f]{40}$/i.test(raw.commit)) {
    issues.push("ruleSnapshot.commit must be a Git commit SHA");
  }
  if (typeof raw.fetchedAt !== "string" || Number.isNaN(Date.parse(raw.fetchedAt))) {
    issues.push("ruleSnapshot.fetchedAt must be an ISO date");
  }
  if (typeof raw.checkedAt !== "string" || Number.isNaN(Date.parse(raw.checkedAt))) {
    issues.push("ruleSnapshot.checkedAt must be an ISO date");
  }
  if (raw.source !== "remote" && raw.source !== "cache" && raw.source !== "offline-cache") {
    issues.push("ruleSnapshot.source is invalid");
  }
  if (
    raw.repository !== RULE_REPOSITORY ||
    raw.ref !== RULE_REF ||
    typeof raw.commit !== "string" ||
    !/^[0-9a-f]{40}$/i.test(raw.commit) ||
    typeof raw.fetchedAt !== "string" ||
    Number.isNaN(Date.parse(raw.fetchedAt)) ||
    typeof raw.checkedAt !== "string" ||
    Number.isNaN(Date.parse(raw.checkedAt)) ||
    (raw.source !== "remote" && raw.source !== "cache" && raw.source !== "offline-cache")
  ) {
    return undefined;
  }
  return {
    repository: RULE_REPOSITORY,
    ref: RULE_REF,
    commit: raw.commit.toLowerCase(),
    fetchedAt: raw.fetchedAt,
    checkedAt: raw.checkedAt,
    source: raw.source,
  };
}
function parseSteps(value: unknown, issues: string[]): ProjectState["steps"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    issues.push("steps must be an object");
    return {};
  }
  const parsed: ProjectState["steps"] = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!PROCESSING_STAGES.includes(key as ProcessingStage)) {
      issues.push(`steps.${key} is not a known processing stage`);
      continue;
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      issues.push(`steps.${key} must be an object`);
      continue;
    }
    const item = raw as Record<string, unknown>;
    if (!(["processing", "ok", "failed", "invalidated"] as unknown[]).includes(item.status)) {
      issues.push(`steps.${key}.status is invalid`);
    }
    if (!isSha256(item.inputHash)) issues.push(`steps.${key}.inputHash must be SHA-256`);
    if (item.outputHash !== undefined && !isSha256(item.outputHash)) {
      issues.push(`steps.${key}.outputHash must be SHA-256`);
    }
    if (typeof item.revision !== "number" || !Number.isInteger(item.revision) || item.revision < 1) {
      issues.push(`steps.${key}.revision must be a positive integer`);
    }
    if (typeof item.updatedAt !== "string" || Number.isNaN(Date.parse(item.updatedAt))) {
      issues.push(`steps.${key}.updatedAt must be an ISO date`);
    }
    if (item.error !== undefined && typeof item.error !== "string") {
      issues.push(`steps.${key}.error must be a string`);
    }
    parsed[key as ProcessingStage] = item as unknown as StepRecord;
  }
  return parsed;
}

function parseApprovals(value: unknown, issues: string[]): ProjectState["approvals"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    issues.push("approvals must be an object");
    return {};
  }
  const parsed: ProjectState["approvals"] = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!REVIEW_GATES.includes(key as ReviewGate)) {
      issues.push(`approvals.${key} is not a review gate`);
      continue;
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      issues.push(`approvals.${key} must be an object`);
      continue;
    }
    const item = raw as Record<string, unknown>;
    if (!isSha256(item.artifactHash)) issues.push(`approvals.${key}.artifactHash must be SHA-256`);
    if (typeof item.revision !== "number" || !Number.isInteger(item.revision) || item.revision < 1) {
      issues.push(`approvals.${key}.revision must be a positive integer`);
    }
    if (typeof item.approvedAt !== "string" || Number.isNaN(Date.parse(item.approvedAt))) {
      issues.push(`approvals.${key}.approvedAt must be an ISO date`);
    }
    parsed[key as ReviewGate] = item as unknown as ApprovalRecord;
  }
  return parsed;
}

export interface BeginStepResult {
  state: ProjectState;
  cached: boolean;
}

export function beginProjectStep(
  current: ProjectState,
  stage: ProcessingStage,
  inputHash: string,
  currentOutputHash: string | undefined,
  now = new Date(),
): BeginStepResult {
  if (!isSha256(inputHash)) throw new Error("inputHash must be SHA-256");
  const existing = current.steps[stage];
  if (
    existing?.status === "ok" &&
    existing.inputHash === inputHash &&
    existing.outputHash !== undefined &&
    existing.outputHash === currentOutputHash
  ) {
    return { state: cloneState(current), cached: true };
  }

  const requiredPosition = stageIndex(stage) * 2;
  if (!existing && workflowPosition(current.stage) < requiredPosition) {
    const priorGate = REVIEW_GATES[stageIndex(stage) - 1];
    throw new Error(
      `${stage} cannot start before the ${priorGate ?? "previous"} review is explicitly approved`,
    );
  }

  let next = cloneState(current);
  const index = stageIndex(stage);
  const inputChanged = existing !== undefined && existing.inputHash !== inputHash;
  const outputChanged =
    existing?.status === "ok" &&
    (currentOutputHash === undefined || existing.outputHash !== currentOutputHash);
  const progressedPastStage = workflowPosition(current.stage) > index * 2;
  const hasDownstreamApproval = REVIEW_GATES.slice(index).some((gate) => next.approvals[gate]);
  if (inputChanged || outputChanged || progressedPastStage || hasDownstreamApproval) {
    next = invalidateFrom(next, stage, now);
  }

  const timestamp = now.toISOString();
  next.stage = stage;
  next.status = "processing";
  next.updatedAt = timestamp;
  delete next.failure;
  next.steps[stage] = {
    status: "processing",
    inputHash,
    revision: next.revision,
    updatedAt: timestamp,
  };
  return { state: next, cached: false };
}

export function completeProjectStep(
  current: ProjectState,
  stage: ProcessingStage,
  outputHash: string,
  now = new Date(),
): ProjectState {
  if (!isSha256(outputHash)) throw new Error("outputHash must be SHA-256");
  const existing = current.steps[stage];
  if (!existing || existing.status !== "processing") {
    throw new Error(`${stage} is not processing`);
  }
  const next = cloneState(current);
  const timestamp = now.toISOString();
  next.steps[stage] = {
    ...existing,
    status: "ok",
    outputHash,
    revision: next.revision,
    updatedAt: timestamp,
  };
  next.stage = reviewStageFor(stage);
  next.status = "review";
  next.updatedAt = timestamp;
  delete next.failure;
  return next;
}

export function failProjectStep(
  current: ProjectState,
  stage: ProcessingStage,
  error: unknown,
  now = new Date(),
): ProjectState {
  const next = cloneState(current);
  const timestamp = now.toISOString();
  const message = error instanceof Error ? error.message : String(error);
  const previous = next.steps[stage];
  next.stage = stage;
  next.status = "failed";
  next.updatedAt = timestamp;
  next.failure = { stage, message, failedAt: timestamp };
  next.steps[stage] = {
    status: "failed",
    inputHash: previous?.inputHash ?? "0".repeat(64),
    revision: next.revision,
    updatedAt: timestamp,
    error: message,
  };
  return next;
}

export function requestRetry(current: ProjectState, now = new Date()): ProjectState {
  if (current.status !== "failed") throw new Error("Only a failed project can enter retry");
  const next = cloneState(current);
  next.status = "retry";
  next.updatedAt = now.toISOString();
  return next;
}

export function requestRevision(
  current: ProjectState,
  stage: ProcessingStage,
  now = new Date(),
): ProjectState {
  const next = invalidateFrom(current, stage, now);
  next.status = "retry";
  return next;
}

export function recordApproval(
  current: ProjectState,
  gate: ReviewGate,
  artifactHash: string,
  now = new Date(),
): ProjectState {
  if (!isSha256(artifactHash)) throw new Error("artifactHash must be SHA-256");
  const expectedStage: ReviewStage = `${gate}_review`;
  if (current.stage !== expectedStage || current.status !== "review") {
    throw new Error(`Cannot approve ${gate}: project must be at ${expectedStage}`);
  }
  const existing = current.approvals[gate];
  if (existing?.artifactHash === artifactHash && existing.revision === current.revision) {
    return cloneState(current);
  }
  const next = cloneState(current);
  const timestamp = now.toISOString();
  next.approvals[gate] = {
    artifactHash,
    revision: next.revision,
    approvedAt: timestamp,
  };
  next.updatedAt = timestamp;
  return next;
}

export function approvalIsCurrent(
  state: ProjectState,
  gate: ReviewGate,
  artifactHash: string,
): boolean {
  const approval = state.approvals[gate];
  return (
    approval !== undefined &&
    approval.revision === state.revision &&
    approval.artifactHash === artifactHash
  );
}

export function advanceApprovedGate(
  current: ProjectState,
  gate: ReviewGate,
  artifactHash: string,
  now = new Date(),
): ProjectState {
  if (!approvalIsCurrent(current, gate, artifactHash)) {
    throw new Error(`${gate} approval does not match the current artifact and revision`);
  }
  const expectedStage: ReviewStage = `${gate}_review`;
  if (current.stage !== expectedStage || current.status !== "review") {
    throw new Error(`Cannot advance ${gate}: project must be at ${expectedStage}`);
  }
  const next = cloneState(current);
  const timestamp = now.toISOString();
  if (gate === "rule") {
    next.stage = "owner_review_pending";
    next.status = "review";
  } else {
    const nextIndex = REVIEW_GATES.indexOf(gate) + 1;
    next.stage = PROCESSING_STAGES[nextIndex];
    next.status = "processing";
  }
  next.updatedAt = timestamp;
  return next;
}

export function markRuleApplied(current: ProjectState, now = new Date()): ProjectState {
  if (current.stage !== "owner_review_pending" || current.status !== "review") {
    throw new Error("Project must be awaiting owner review");
  }
  const next = cloneState(current);
  next.stage = "rule_applied";
  next.updatedAt = now.toISOString();
  return next;
}

export function invalidateFrom(
  current: ProjectState,
  stage: ProcessingStage,
  now = new Date(),
): ProjectState {
  const next = cloneState(current);
  const index = stageIndex(stage);
  const timestamp = now.toISOString();
  next.revision += 1;
  next.stage = stage;
  next.status = "retry";
  next.updatedAt = timestamp;
  delete next.failure;

  for (const invalidStage of PROCESSING_STAGES.slice(index)) {
    const record = next.steps[invalidStage];
    if (record) {
      next.steps[invalidStage] = {
        ...record,
        status: "invalidated",
        revision: next.revision,
        updatedAt: timestamp,
      };
    }
  }
  // Upstream approvals remain valid for a downstream-only revision. Carry their
  // revision forward so prerequisite checks remain strict without re-asking OK.
  for (const gate of REVIEW_GATES.slice(0, index)) {
    const approval = next.approvals[gate];
    if (approval) next.approvals[gate] = { ...approval, revision: next.revision };
  }
  for (const gate of REVIEW_GATES.slice(index)) delete next.approvals[gate];
  return next;
}

function workflowPosition(stage: WorkflowStage): number {
  const index = ALL_STAGES.indexOf(stage);
  return index < 0 ? 0 : index;
}

function cloneState(state: ProjectState): ProjectState {
  return structuredClone(state);
}

export async function loadProjectState(filePath: string): Promise<ProjectState> {
  return parseProjectState(await readJsonFile(filePath));
}

export async function saveProjectState(filePath: string, state: ProjectState): Promise<void> {
  await writeJsonFile(filePath, parseProjectState(state));
}

export const reviewGateForProcessingStage = gateForStage;
export const processingStageForReviewGate = processingStageForGate;
