import { access, stat } from "node:fs/promises";
import path from "node:path";
import { approvalArtifactFiles, hashApprovalArtifact } from "./approval.js";
import { hashFiles } from "./hash.js";
import {
  structureExtractionInputHash,
  structureExtractionOutputFiles,
} from "./integrity.js";
import { readJsonFile } from "./json.js";
import type { ProjectPaths } from "./paths.js";
import {
  FLOW_PRESENTATION_SETTINGS,
  GLOBAL_PRESENTATION_SETTINGS,
} from "./presentation-settings.js";
import {
  MAX_ANIMATION_MS,
  parseAnimation,
  parseStructure,
  type AnimationDocument,
  type DiagramElement,
  type RelationCommand,
  type StructureDocument,
} from "./schema.js";
import { loadProjectState, type ProjectState, type ReviewGate, type WorkflowStage } from "./state.js";

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  issues: ValidationIssue[];
  summary: {
    elements: number;
    animations: number;
    completeAtMs: number;
    holdUntilMs: number;
  };
}

export interface ValidateProjectOptions {
  final?: boolean;
}

export async function validateProjectDocuments(
  structureValue: unknown,
  animationValue: unknown,
): Promise<ValidationReport> {
  const issues: ValidationIssue[] = [];
  let structure: StructureDocument | undefined;
  let animation: AnimationDocument | undefined;
  try {
    structure = parseStructure(structureValue);
  } catch (error) {
    appendSchemaIssues(issues, "structure", error);
  }
  try {
    animation = parseAnimation(animationValue);
  } catch (error) {
    appendSchemaIssues(issues, "animation", error);
  }
  if (structure) validateStructureSemantics(structure, issues);
  if (structure && animation) validateAnimationSemantics(structure, animation, issues);
  return {
    ok: issues.length === 0,
    issues,
    summary: {
      elements: structure?.elements.length ?? 0,
      animations: animation?.items.length ?? 0,
      completeAtMs: animation?.completeAtMs ?? 0,
      holdUntilMs: animation?.holdUntilMs ?? 0,
    },
  };
}

export async function validateProjectDirectory(
  paths: ProjectPaths,
  options: ValidateProjectOptions = {},
): Promise<ValidationReport> {
  const [structureValue, animationValue, state] = await Promise.all([
    readJsonFile(paths.structure),
    readJsonFile(paths.animation),
    loadProjectState(paths.projectState),
  ]);
  const report = await validateProjectDocuments(structureValue, animationValue);
  const issues = [...report.issues];
  validateStateConsistency(state, paths, issues);

  let structure: StructureDocument | undefined;
  try {
    structure = parseStructure(structureValue);
  } catch {
    // Schema issues are already included above.
  }
  if (structure) {
    const structureOutputs = structureExtractionOutputFiles(paths, structure);
    for (const element of structure.elements) {
      const expected = `layers/${element.id}.png`;
      if (element.asset !== expected) {
        issues.push({
          code: "asset.canonical",
          path: `structure.elements.${element.id}.asset`,
          message: `asset must be ${expected}`,
        });
      }
      const layerFile = path.join(paths.privateDir, ...expected.split("/"));
      await requireFile(layerFile, "asset.missing", issues);
      if (element.kind === "arrow") {
        const svgFile = path.join(paths.layersDir, `${element.id}.svg`);
        const previewFile = path.join(paths.previewsDir, `${element.id}.png`);
        await requireFile(svgFile, "arrow.svg.missing", issues);
        await requireFile(previewFile, "arrow.preview.missing", issues);
      }
    }
    const extraction = state.steps.structure_extracting;
    if (extraction?.status === "ok") {
      const currentHash = await hashFiles(structureOutputs, paths.privateDir).catch(() => undefined);
      if (!currentHash || extraction.outputHash !== currentHash) {
        issues.push({
          code: "state.structure-stale",
          path: "project.steps.structure_extracting.outputHash",
          message: "extracted layer hash no longer matches the completed structure step",
        });
      }
      const currentInputHash = await structureExtractionInputHash(paths, structure).catch(
        () => undefined,
      );
      if (!currentInputHash || extraction.inputHash !== currentInputHash) {
        issues.push({
          code: "state.structure-input-stale",
          path: "project.steps.structure_extracting.inputHash",
          message: "structure or animation changed after layer extraction",
        });
      }
    }
  }
  await requireFile(paths.generatedImage, "generated-image.missing", issues);
  await requireFile(paths.contactSheet, "contact-sheet.missing", issues);
  await validateStoredApprovals(paths, state, issues);

  if (options.final) {
    await requireNonemptyFile(paths.finalVideo, "video.missing", issues);
    if (workflowPosition(state.stage) < workflowPosition("video_review")) {
      issues.push({
        code: "state.not-rendered",
        path: "project.stage",
        message: "final validation requires video_review or a later stage",
      });
    }
    if (state.steps.rendering?.status !== "ok") {
      issues.push({
        code: "state.render-incomplete",
        path: "project.steps.rendering",
        message: "rendering step must be OK for final validation",
      });
    } else {
      const currentVideoHash = await hashFiles([paths.finalVideo], paths.projectRoot).catch(
        () => undefined,
      );
      if (!currentVideoHash || state.steps.rendering.outputHash !== currentVideoHash) {
        issues.push({
          code: "state.render-stale",
          path: "project.steps.rendering.outputHash",
          message: "rendered video hash no longer matches the verified rendering step",
        });
      }
    }
  }

  return { ...report, ok: issues.length === 0, issues };
}

function validateStructureSemantics(
  structure: StructureDocument,
  issues: ValidationIssue[],
): void {
  const seen = new Set<string>();
  const byId = new Map<string, DiagramElement>();
  for (const element of structure.elements) {
    if (seen.has(element.id)) {
      issues.push({ code: "element.duplicate", path: `elements.${element.id}`, message: "element ID is duplicated" });
    }
    seen.add(element.id);
    byId.set(element.id, element);
  }
  for (const element of structure.elements) {
    for (const target of element.connectsTo ?? []) {
      if (!byId.has(target)) {
        issues.push({
          code: "connection.unknown",
          path: `elements.${element.id}.connectsTo`,
          message: `unknown target: ${target}`,
        });
      }
      if (target === element.id) {
        issues.push({
          code: "connection.self",
          path: `elements.${element.id}.connectsTo`,
          message: "an element may not connect to itself",
        });
      }
    }
  }
  const arrows = structure.elements.filter((element) => element.kind === "arrow");
  validateGlobalPresentationSettings(structure, arrows, issues);
  if (structure.diagramType === "comparison" && arrows.length > 0) {
    issues.push({
      code: "comparison.arrow-forbidden",
      path: "elements",
      message: "comparison diagrams must use parallel layout without arrows",
    });
  }
  if (structure.diagramType === "flow" && arrows.length === 0) {
    issues.push({
      code: "flow.arrow-required",
      path: "elements",
      message: "flow diagrams require at least one directional arrow",
    });
  }
  if (structure.diagramType === "cycle") validateCycle(structure, issues);
}

function validateGlobalPresentationSettings(
  structure: StructureDocument,
  arrows: DiagramElement[],
  issues: ValidationIssue[],
): void {
  const label = GLOBAL_PRESENTATION_SETTINGS.label;
  for (const element of structure.elements) {
    if (element.kind === "text" && element.textRole === "label") {
      const style = element.textStyle;
      if (
        !style ||
        style.fontWeight !== label.fontWeight ||
        style.fontSize !== label.fontSize ||
        style.letterSpacing !== label.letterSpacing ||
        style.lineHeight !== label.lineHeight ||
        style.color !== label.color ||
        style.align !== label.align
      ) {
        issues.push({
          code: "global.label-style",
          path: `elements.${element.id}.textStyle`,
          message: "labels must use the shared font, color, spacing, and center alignment settings",
        });
      }
    }
  }

  const arrowStyle = GLOBAL_PRESENTATION_SETTINGS.arrow;
  for (const arrow of arrows) {
    const relation = arrow.relationPath;
    if (!relation || relation.strokeWidth !== arrowStyle.strokeWidth || relation.color !== arrowStyle.color) {
      issues.push({
        code: "global.arrow-style",
        path: `elements.${arrow.id}.relationPath`,
        message: "arrows must use the shared color and stroke width settings",
      });
    }
  }

  if (structure.diagramType !== "flow") return;
  for (const arrow of arrows) {
    const commands = arrow.relationPath?.commands;
    const start = commands?.[0];
    const end = commands?.[1];
    const isStandardFlowArrow =
      commands?.length === 2 &&
      start?.type === "M" &&
      end?.type === "L" &&
      end.x > start.x &&
      end.y === start.y &&
      Math.abs(end.x - start.x - FLOW_PRESENTATION_SETTINGS.arrowLength) < 0.001;
    if (!isStandardFlowArrow) {
      issues.push({
        code: "flow.arrow-geometry",
        path: `elements.${arrow.id}.relationPath`,
        message: `flow arrows must be right-facing straight lines with length ${FLOW_PRESENTATION_SETTINGS.arrowLength}`,
      });
    }
  }
}

function validateAnimationSemantics(
  structure: StructureDocument,
  animation: AnimationDocument,
  issues: ValidationIssue[],
): void {
  const elements = new Map(structure.elements.map((element) => [element.id, element]));
  const animated = new Set<string>();
  const syncGroups = new Map<
    string,
    Array<{ item: AnimationDocument["items"][number]; element: DiagramElement }>
  >();
  for (const [index, item] of animation.items.entries()) {
    const itemPath = `animation.items[${index}]`;
    const element = elements.get(item.elementId);
    if (!element) {
      issues.push({ code: "animation.unknown", path: `${itemPath}.elementId`, message: "elementId does not exist" });
      continue;
    }
    if (animated.has(item.elementId)) {
      issues.push({ code: "animation.duplicate", path: `${itemPath}.elementId`, message: "element is animated more than once" });
    }
    animated.add(item.elementId);
    if (element.syncGroup !== item.syncGroup) {
      issues.push({
        code: "animation.sync-group-declaration",
        path: `${itemPath}.syncGroup`,
        message: "animation syncGroup must match the structure element syncGroup",
      });
    }
    if (item.syncGroup) {
      const members = syncGroups.get(item.syncGroup) ?? [];
      members.push({ item, element });
      syncGroups.set(item.syncGroup, members);
    }
    const expectedMotion = element.kind === "arrow" ? "draw" : "fade";
    if (item.motion !== expectedMotion) {
      issues.push({
        code: "animation.motion",
        path: `${itemPath}.motion`,
        message: `${element.kind} requires ${expectedMotion} motion`,
      });
    }
    if (item.delayMs + item.durationMs > MAX_ANIMATION_MS) {
      issues.push({
        code: "animation.too-long",
        path: itemPath,
        message: `animation must finish by ${MAX_ANIMATION_MS}ms`,
      });
    }
  }
  for (const [syncGroup, members] of syncGroups) {
    const kinds = new Set(members.map(({ element }) => element.kind));
    if (!kinds.has("icon") || !kinds.has("text") || kinds.has("arrow")) {
      issues.push({
        code: "animation.sync-group-members",
        path: `animation.syncGroup.${syncGroup}`,
        message: "syncGroup must contain at least one icon and one text element and no arrows",
      });
    }
    const reference = members[0]?.item;
    if (
      reference &&
      members.some(
        ({ item }) =>
          item.order !== reference.order ||
          item.delayMs !== reference.delayMs ||
          item.durationMs !== reference.durationMs,
      )
    ) {
      issues.push({
        code: "animation.sync-group-timing",
        path: `animation.syncGroup.${syncGroup}`,
        message: "icon and text in a syncGroup must share order, delayMs, and durationMs",
      });
    }
  }
  for (const element of structure.elements) {
    if (!animated.has(element.id)) {
      issues.push({
        code: "animation.missing",
        path: `animation.items`,
        message: `missing final-state animation for ${element.id}`,
      });
    }
  }
}

function validateCycle(structure: StructureDocument, issues: ValidationIssue[]): void {
  const nodes = structure.elements.filter((element) => element.kind !== "arrow");
  const arrows = structure.elements.filter((element) => element.kind === "arrow");
  if (nodes.length < 3) {
    issues.push({ code: "cycle.nodes", path: "elements", message: "cycle requires at least three nodes" });
    return;
  }
  const centers = nodes.map((node) => ({
    id: node.id,
    x: node.box.x + node.box.width / 2,
    y: node.box.y + node.box.height / 2,
  }));
  const center = {
    x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length,
    y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length,
  };
  const polar = centers
    .map((point) => ({
      ...point,
      angle: normalizeAngle(Math.atan2(point.y - center.y, point.x - center.x)),
      radius: Math.hypot(point.x - center.x, point.y - center.y),
    }))
    .sort((left, right) => left.angle - right.angle);
  const averageRadius = polar.reduce((sum, point) => sum + point.radius, 0) / polar.length;
  if (averageRadius <= 0 || polar.some((point) => Math.abs(point.radius - averageRadius) > averageRadius * 0.25)) {
    issues.push({
      code: "cycle.radius",
      path: "elements[].box",
      message: "cycle node centers must lie on one circle within 25% radius tolerance",
    });
  }
  const expectedGap = (Math.PI * 2) / polar.length;
  const angleTolerance = Math.max(0.18, expectedGap * 0.2);
  for (let index = 0; index < polar.length; index += 1) {
    const current = polar[index].angle;
    const next = index === polar.length - 1 ? polar[0].angle + Math.PI * 2 : polar[index + 1].angle;
    if (Math.abs(next - current - expectedGap) > angleTolerance) {
      issues.push({
        code: "cycle.angle",
        path: "elements[].box",
        message: "cycle node centers must use equal angular spacing",
      });
      break;
    }
  }

  if (arrows.length !== nodes.length) {
    issues.push({
      code: "cycle.arrow-count",
      path: "elements",
      message: "cycle requires one curved arrow per node",
    });
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const outgoing = new Map<string, number>();
  const incoming = new Map<string, number>();
  for (const arrow of arrows) {
    const connections = arrow.connectsTo ?? [];
    if (connections.length !== 2 || !connections.every((id) => nodeIds.has(id)) || connections[0] === connections[1]) {
      issues.push({
        code: "cycle.connection",
        path: `elements.${arrow.id}.connectsTo`,
        message: "cycle arrow connectsTo must be [sourceNodeId, targetNodeId]",
      });
      continue;
    }
    outgoing.set(connections[0], (outgoing.get(connections[0]) ?? 0) + 1);
    incoming.set(connections[1], (incoming.get(connections[1]) ?? 0) + 1);
    if (!arrow.relationPath?.commands.some((command) => command.type === "Q" || command.type === "C")) {
      issues.push({
        code: "cycle.curve",
        path: `elements.${arrow.id}.relationPath`,
        message: "cycle arrows must contain a Q or C curve",
      });
    }
  }
  for (const node of nodes) {
    if ((outgoing.get(node.id) ?? 0) !== 1 || (incoming.get(node.id) ?? 0) !== 1) {
      issues.push({
        code: "cycle.graph",
        path: `elements.${node.id}`,
        message: "each cycle node must have exactly one incoming and one outgoing arrow",
      });
    }
  }
}

function normalizeAngle(value: number): number {
  return value < 0 ? value + Math.PI * 2 : value;
}

function appendSchemaIssues(issues: ValidationIssue[], document: string, error: unknown): void {
  const list =
    error instanceof Error && "issues" in error && Array.isArray((error as { issues?: unknown }).issues)
      ? ((error as { issues: string[] }).issues)
      : [error instanceof Error ? error.message : String(error)];
  for (const message of list) issues.push({ code: "schema", path: document, message });
}

function validateStateConsistency(
  state: ProjectState,
  paths: ProjectPaths,
  issues: ValidationIssue[],
): void {
  if (state.projectId !== paths.projectId) {
    issues.push({ code: "state.id", path: "project.projectId", message: "projectId does not match its directory" });
  }
  if (state.status === "failed" && !state.failure) {
    issues.push({ code: "state.failure", path: "project.failure", message: "failed status requires failure details" });
  }
  if (state.status !== "failed" && state.failure) {
    issues.push({ code: "state.failure.stale", path: "project.failure", message: "failure details are stale" });
  }
  const reviewStages = new Set(["image_review", "structure_review", "video_review", "rule_review", "owner_review_pending", "rule_applied"]);
  if (state.status === "review" && !reviewStages.has(state.stage)) {
    issues.push({ code: "state.stage", path: "project.stage", message: "review status requires a review stage" });
  }
}

async function validateStoredApprovals(
  paths: ProjectPaths,
  state: ProjectState,
  issues: ValidationIssue[],
): Promise<void> {
  for (const gate of ["image", "structure", "video", "rule"] as ReviewGate[]) {
    const approval = state.approvals[gate];
    if (!approval) continue;
    const artifacts = await approvalArtifactFiles(paths, gate);
    const missing = await firstMissing(artifacts);
    if (missing) {
      issues.push({ code: "approval.artifact-missing", path: `project.approvals.${gate}`, message: `approved artifact is missing: ${missing}` });
      continue;
    }
    const currentHash = await hashApprovalArtifact(paths, gate);
    if (currentHash !== approval.artifactHash) {
      issues.push({ code: "approval.stale", path: `project.approvals.${gate}`, message: "approved artifact hash no longer matches" });
    }
    if (approval.revision > state.revision) {
      issues.push({ code: "approval.revision", path: `project.approvals.${gate}.revision`, message: "approval revision is ahead of project revision" });
    }
  }
}

async function firstMissing(files: string[]): Promise<string | undefined> {
  for (const file of files) {
    try {
      await access(file);
    } catch {
      return file;
    }
  }
  return undefined;
}

async function requireFile(file: string, code: string, issues: ValidationIssue[]): Promise<void> {
  try {
    await access(file);
  } catch {
    issues.push({ code, path: file, message: "required file is missing" });
  }
}

async function requireNonemptyFile(file: string, code: string, issues: ValidationIssue[]): Promise<void> {
  try {
    const details = await stat(file);
    if (!details.isFile() || details.size === 0) throw new Error("empty");
  } catch {
    issues.push({ code, path: file, message: "required non-empty file is missing" });
  }
}

function workflowPosition(stage: WorkflowStage): number {
  return [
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
  ].indexOf(stage);
}
