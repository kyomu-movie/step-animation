export const NORMALIZED_SIZE = 1_000;
export const MAX_ANIMATION_MS = 10_000;
export const DEFAULT_HOLD_UNTIL_MS = 16_000;
export const REQUIRED_BACKGROUND_ASSET = "items/黒板.png";

export type DiagramType = "flow" | "cycle" | "comparison" | "steps" | "freeform";
export type ElementKind = "text" | "icon" | "arrow";
export type Motion = "fade" | "draw";

export interface CanvasSize {
  width: 1920;
  height: 1080;
}

export interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const VISUAL_PALETTE = {
  white: "#f9f9f9",
  black: "#030303",
  primaryAccent: "#CF6767",
  secondaryAccent: "#68a9cf",
  optionalAccent: "#FFCE1F",
} as const;

export const TEXT_COLORS = [
  VISUAL_PALETTE.white,
  VISUAL_PALETTE.black,
  VISUAL_PALETTE.primaryAccent,
  VISUAL_PALETTE.secondaryAccent,
  VISUAL_PALETTE.optionalAccent,
] as const;
export type TextColor = (typeof TEXT_COLORS)[number];

export interface TextStyle {
  fontWeight: 700 | 900;
  /** Font size in output pixels on the 1920x1080 canvas. */
  fontSize: number;
  /** Extra advance between glyphs in output pixels. */
  letterSpacing?: number;
  /** Line-height multiplier. */
  lineHeight?: number;
  color: TextColor;
  align: "left" | "center" | "right";
}

export interface MoveCommand {
  type: "M";
  x: number;
  y: number;
}

export interface LineCommand {
  type: "L";
  x: number;
  y: number;
}

export interface QuadraticCommand {
  type: "Q";
  cx: number;
  cy: number;
  x: number;
  y: number;
}

export interface CubicCommand {
  type: "C";
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x: number;
  y: number;
}

export type RelationCommand =
  | MoveCommand
  | LineCommand
  | QuadraticCommand
  | CubicCommand;

export interface RelationPath {
  strokeWidth: number;
  color: TextColor;
  commands: RelationCommand[];
}

export interface DiagramElement {
  id: string;
  label: string;
  kind: ElementKind;
  textRole?: "title" | "label" | "supporting";
  /** Shared by an icon and the text that describes it. */
  syncGroup?: string;
  box: NormalizedBox;
  textStyle?: TextStyle;
  asset?: string;
  connectsTo?: string[];
  relationPath?: RelationPath;
}

export interface StructureDocument {
  version: 1;
  canvas: CanvasSize;
  backgroundAsset: typeof REQUIRED_BACKGROUND_ASSET;
  diagramType: DiagramType;
  elements: DiagramElement[];
}

export interface AnimationItem {
  elementId: string;
  /** Shared by an icon and the text that must fade with it. */
  syncGroup?: string;
  order: number;
  /** Absolute start time from the beginning of the composition. */
  delayMs: number;
  durationMs: number;
  motion: Motion;
}

export interface AnimationDocument {
  version: 1;
  completeAtMs: 10_000;
  holdUntilMs: 16_000;
  items: AnimationItem[];
}

export interface ImagePlanDocument {
  version: 1;
  structure: StructureDocument;
  animation: AnimationDocument;
}

export class SchemaError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid project data:\n${issues.map((issue) => `- ${issue}`).join("\n")}`);
    this.name = "SchemaError";
    this.issues = issues;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function readNumber(
  value: unknown,
  path: string,
  issues: string[],
): number | undefined {
  if (!isFiniteNumber(value)) {
    issues.push(`${path} must be a finite number`);
    return undefined;
  }
  return value;
}

function readNormalized(
  value: unknown,
  path: string,
  issues: string[],
): number | undefined {
  const number = readNumber(value, path, issues);
  if (number !== undefined && (number < 0 || number > NORMALIZED_SIZE)) {
    issues.push(`${path} must be between 0 and ${NORMALIZED_SIZE}`);
  }
  return number;
}

function parseBox(value: unknown, path: string, issues: string[]): NormalizedBox | undefined {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return undefined;
  }

  const x = readNormalized(value.x, `${path}.x`, issues);
  const y = readNormalized(value.y, `${path}.y`, issues);
  const width = readNormalized(value.width, `${path}.width`, issues);
  const height = readNormalized(value.height, `${path}.height`, issues);

  if (width !== undefined && width <= 0) {
    issues.push(`${path}.width must be greater than 0`);
  }
  if (height !== undefined && height <= 0) {
    issues.push(`${path}.height must be greater than 0`);
  }
  if (x !== undefined && width !== undefined && x + width > NORMALIZED_SIZE) {
    issues.push(`${path} extends past the right canvas edge`);
  }
  if (y !== undefined && height !== undefined && y + height > NORMALIZED_SIZE) {
    issues.push(`${path} extends past the bottom canvas edge`);
  }

  if ([x, y, width, height].some((part) => part === undefined)) {
    return undefined;
  }
  return { x: x!, y: y!, width: width!, height: height! };
}

function parseCommand(
  value: unknown,
  path: string,
  issues: string[],
): RelationCommand | undefined {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return undefined;
  }

  const type = value.type;
  if (type !== "M" && type !== "L" && type !== "Q" && type !== "C") {
    issues.push(`${path}.type must be M, L, Q, or C`);
    return undefined;
  }

  const x = readNormalized(value.x, `${path}.x`, issues);
  const y = readNormalized(value.y, `${path}.y`, issues);
  if (x === undefined || y === undefined) {
    return undefined;
  }

  if (type === "M") return { type, x, y };
  if (type === "L") return { type, x, y };

  if (type === "Q") {
    const cx = readNormalized(value.cx, `${path}.cx`, issues);
    const cy = readNormalized(value.cy, `${path}.cy`, issues);
    return cx === undefined || cy === undefined ? undefined : { type, cx, cy, x, y };
  }

  const c1x = readNormalized(value.c1x, `${path}.c1x`, issues);
  const c1y = readNormalized(value.c1y, `${path}.c1y`, issues);
  const c2x = readNormalized(value.c2x, `${path}.c2x`, issues);
  const c2y = readNormalized(value.c2y, `${path}.c2y`, issues);
  return [c1x, c1y, c2x, c2y].some((part) => part === undefined)
    ? undefined
    : { type, c1x: c1x!, c1y: c1y!, c2x: c2x!, c2y: c2y!, x, y };
}

function parseRelationPath(
  value: unknown,
  path: string,
  issues: string[],
): RelationPath | undefined {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return undefined;
  }

  const strokeWidth = readNumber(value.strokeWidth, `${path}.strokeWidth`, issues);
  if (strokeWidth !== undefined && strokeWidth <= 0) {
    issues.push(`${path}.strokeWidth must be greater than 0`);
  }
  if (!TEXT_COLORS.includes(value.color as TextColor)) {
    issues.push(`${path}.color must be one of ${TEXT_COLORS.join(", ")}`);
  }
  if (!Array.isArray(value.commands)) {
    issues.push(`${path}.commands must be an array`);
    return undefined;
  }

  const commands = value.commands
    .map((command, index) => parseCommand(command, `${path}.commands[${index}]`, issues))
    .filter((command): command is RelationCommand => command !== undefined);

  if (commands.length < 2) {
    issues.push(`${path}.commands must contain a move and at least one drawing command`);
  }
  if (commands[0]?.type !== "M") {
    issues.push(`${path}.commands[0] must be an M command`);
  }
  if (commands.slice(1).some((command) => command.type === "M")) {
    issues.push(`${path}.commands may contain M only as the first command`);
  }

  if (
    strokeWidth === undefined ||
    !TEXT_COLORS.includes(value.color as TextColor) ||
    commands.length !== value.commands.length
  ) {
    return undefined;
  }

  return { strokeWidth, color: value.color as TextColor, commands };
}

function parseTextStyle(value: unknown, path: string, issues: string[]): TextStyle | undefined {
  if (!isRecord(value)) {
    issues.push(`${path} must be an object`);
    return undefined;
  }
  if (value.fontWeight !== 700 && value.fontWeight !== 900) {
    issues.push(`${path}.fontWeight must be 700 or 900`);
  }
  const fontSize = readNumber(value.fontSize, `${path}.fontSize`, issues);
  if (fontSize !== undefined && (fontSize < 8 || fontSize > 300)) {
    issues.push(`${path}.fontSize must be between 8 and 300 pixels`);
  }
  const letterSpacing =
    value.letterSpacing === undefined
      ? undefined
      : readNumber(value.letterSpacing, `${path}.letterSpacing`, issues);
  if (letterSpacing !== undefined && (letterSpacing < 0 || letterSpacing > 40)) {
    issues.push(`${path}.letterSpacing must be between 0 and 40 pixels`);
  }
  const lineHeight =
    value.lineHeight === undefined
      ? undefined
      : readNumber(value.lineHeight, `${path}.lineHeight`, issues);
  if (lineHeight !== undefined && (lineHeight < 1 || lineHeight > 2)) {
    issues.push(`${path}.lineHeight must be between 1 and 2`);
  }
  if (!TEXT_COLORS.includes(value.color as TextColor)) {
    issues.push(`${path}.color must be one of ${TEXT_COLORS.join(", ")}`);
  }
  if (value.align !== "left" && value.align !== "center" && value.align !== "right") {
    issues.push(`${path}.align must be left, center, or right`);
  }
  if (
    (value.fontWeight !== 700 && value.fontWeight !== 900) ||
    fontSize === undefined ||
    !TEXT_COLORS.includes(value.color as TextColor) ||
    (value.align !== "left" && value.align !== "center" && value.align !== "right")
  ) {
    return undefined;
  }
  return {
    fontWeight: value.fontWeight,
    fontSize,
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    color: value.color as TextColor,
    align: value.align,
  };
}

export function parseStructure(value: unknown): StructureDocument {
  const issues: string[] = [];
  if (!isRecord(value)) throw new SchemaError(["structure must be an object"]);

  if (value.version !== 1) issues.push("version must be 1");
  if (!isRecord(value.canvas)) {
    issues.push("canvas must be an object");
  } else if (value.canvas.width !== 1920 || value.canvas.height !== 1080) {
    issues.push("canvas must be exactly 1920x1080");
  }
  if (value.backgroundAsset !== REQUIRED_BACKGROUND_ASSET) {
    issues.push(`backgroundAsset must be exactly ${REQUIRED_BACKGROUND_ASSET}`);
  }
  const diagramTypes: DiagramType[] = ["flow", "cycle", "comparison", "steps", "freeform"];
  if (!diagramTypes.includes(value.diagramType as DiagramType)) {
    issues.push("diagramType must be flow, cycle, comparison, steps, or freeform");
  }
  if (!Array.isArray(value.elements)) {
    issues.push("elements must be an array");
    throw new SchemaError(issues);
  }

  const elements: DiagramElement[] = [];
  for (const [index, raw] of value.elements.entries()) {
    const path = `elements[${index}]`;
    if (!isRecord(raw)) {
      issues.push(`${path} must be an object`);
      continue;
    }
    if (typeof raw.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw.id)) {
      issues.push(`${path}.id must use only letters, numbers, _ or - and may not start with punctuation`);
    }
    if (typeof raw.label !== "string" || raw.label.trim() === "") {
      issues.push(`${path}.label must be a non-empty string`);
    }
    if (raw.kind !== "text" && raw.kind !== "icon" && raw.kind !== "arrow") {
      issues.push(`${path}.kind must be text, icon, or arrow`);
    }
    const textRole =
      raw.textRole === "title" || raw.textRole === "label" || raw.textRole === "supporting"
        ? raw.textRole
        : undefined;
    if (raw.textRole !== undefined && textRole === undefined) {
      issues.push(`${path}.textRole must be title, label, or supporting`);
    }
    if (raw.kind !== "text" && raw.textRole !== undefined) {
      issues.push(`${path}.textRole is allowed only for text elements`);
    }
    const syncGroup =
      raw.syncGroup === undefined
        ? undefined
        : typeof raw.syncGroup === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw.syncGroup)
          ? raw.syncGroup
          : undefined;
    if (raw.syncGroup !== undefined && syncGroup === undefined) {
      issues.push(
        `${path}.syncGroup must use only letters, numbers, _ or - and may not start with punctuation`,
      );
    }
    if (raw.kind === "arrow" && raw.syncGroup !== undefined) {
      issues.push(`${path}.syncGroup is allowed only for text and icon elements`);
    }
    const box = parseBox(raw.box, `${path}.box`, issues);
    const textStyle =
      raw.textStyle === undefined
        ? undefined
        : parseTextStyle(raw.textStyle, `${path}.textStyle`, issues);
    if (raw.kind === "text" && raw.textStyle === undefined) {
      issues.push(`${path}.textStyle is required for text elements`);
    }
    if (raw.kind !== "text" && raw.textStyle !== undefined) {
      issues.push(`${path}.textStyle is allowed only for text elements`);
    }
    if (raw.asset !== undefined && typeof raw.asset !== "string") {
      issues.push(`${path}.asset must be a string`);
    }
    if (
      raw.connectsTo !== undefined &&
      (!Array.isArray(raw.connectsTo) || raw.connectsTo.some((target) => typeof target !== "string"))
    ) {
      issues.push(`${path}.connectsTo must be an array of element IDs`);
    }

    const relationPath =
      raw.relationPath === undefined
        ? undefined
        : parseRelationPath(raw.relationPath, `${path}.relationPath`, issues);
    if (raw.kind === "arrow" && raw.relationPath === undefined) {
      issues.push(`${path}.relationPath is required for arrows`);
    }
    if (raw.kind !== "arrow" && raw.relationPath !== undefined) {
      issues.push(`${path}.relationPath is allowed only for arrows`);
    }

    if (
      typeof raw.id === "string" &&
      typeof raw.label === "string" && raw.label.trim() !== "" &&
      (raw.kind === "text" || raw.kind === "icon" || raw.kind === "arrow") &&
      box !== undefined &&
      (raw.textStyle === undefined || textStyle !== undefined) &&
      (raw.relationPath === undefined || relationPath !== undefined)
    ) {
      elements.push({
        id: raw.id,
        label: raw.label,
        kind: raw.kind,
        ...(textRole ? { textRole } : {}),
        ...(syncGroup ? { syncGroup } : {}),
        box,
        ...(textStyle ? { textStyle } : {}),
        ...(typeof raw.asset === "string" ? { asset: raw.asset } : {}),
        ...(Array.isArray(raw.connectsTo)
          ? { connectsTo: raw.connectsTo.filter((target): target is string => typeof target === "string") }
          : {}),
        ...(relationPath ? { relationPath } : {}),
      });
    }
  }

  if (value.elements.length === 0) issues.push("elements must not be empty");

  if (issues.length > 0) throw new SchemaError(issues);
  return {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    backgroundAsset: REQUIRED_BACKGROUND_ASSET,
    diagramType: value.diagramType as DiagramType,
    elements,
  };
}

export function parseAnimation(value: unknown): AnimationDocument {
  const issues: string[] = [];
  if (!isRecord(value)) throw new SchemaError(["animation must be an object"]);
  if (value.version !== 1) issues.push("version must be 1");

  const completeAtMs = readNumber(value.completeAtMs, "completeAtMs", issues);
  const holdUntilMs = readNumber(value.holdUntilMs, "holdUntilMs", issues);
  if (completeAtMs !== undefined && completeAtMs !== MAX_ANIMATION_MS) {
    issues.push(`completeAtMs must be exactly ${MAX_ANIMATION_MS}`);
  }
  if (holdUntilMs !== undefined && holdUntilMs !== DEFAULT_HOLD_UNTIL_MS) {
    issues.push(`holdUntilMs must be exactly ${DEFAULT_HOLD_UNTIL_MS}`);
  }
  if (!Array.isArray(value.items)) {
    issues.push("items must be an array");
    throw new SchemaError(issues);
  }

  const items: AnimationItem[] = [];
  for (const [index, raw] of value.items.entries()) {
    const path = `items[${index}]`;
    if (!isRecord(raw)) {
      issues.push(`${path} must be an object`);
      continue;
    }
    if (typeof raw.elementId !== "string" || raw.elementId === "") {
      issues.push(`${path}.elementId must be a non-empty string`);
    }
    const syncGroup =
      raw.syncGroup === undefined
        ? undefined
        : typeof raw.syncGroup === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw.syncGroup)
          ? raw.syncGroup
          : undefined;
    if (raw.syncGroup !== undefined && syncGroup === undefined) {
      issues.push(
        `${path}.syncGroup must use only letters, numbers, _ or - and may not start with punctuation`,
      );
    }
    const order = readNumber(raw.order, `${path}.order`, issues);
    const delayMs = readNumber(raw.delayMs, `${path}.delayMs`, issues);
    const durationMs = readNumber(raw.durationMs, `${path}.durationMs`, issues);
    if (order !== undefined && (!Number.isInteger(order) || order < 0)) {
      issues.push(`${path}.order must be a non-negative integer`);
    }
    if (delayMs !== undefined && delayMs < 0) issues.push(`${path}.delayMs must be at least 0`);
    if (durationMs !== undefined && durationMs <= 0) {
      issues.push(`${path}.durationMs must be greater than 0`);
    }
    if (raw.motion !== "fade" && raw.motion !== "draw") {
      issues.push(`${path}.motion must be fade or draw`);
    }

    if (
      typeof raw.elementId === "string" &&
      order !== undefined &&
      delayMs !== undefined &&
      durationMs !== undefined &&
      (raw.motion === "fade" || raw.motion === "draw")
    ) {
      items.push({
        elementId: raw.elementId,
        ...(syncGroup ? { syncGroup } : {}),
        order,
        delayMs,
        durationMs,
        motion: raw.motion,
      });
    }
  }

  if (issues.length > 0) throw new SchemaError(issues);
  return {
    version: 1,
    completeAtMs: completeAtMs as 10_000,
    holdUntilMs: holdUntilMs as 16_000,
    items,
  };
}

export function parseImagePlan(value: unknown): ImagePlanDocument {
  if (!isRecord(value)) throw new SchemaError(["image plan must be an object"]);
  const issues: string[] = [];
  if (value.version !== 1) issues.push("image plan version must be 1");
  let structure: StructureDocument | undefined;
  let animation: AnimationDocument | undefined;
  try {
    structure = parseStructure(value.structure);
  } catch (error) {
    issues.push(...schemaIssuesWithPrefix(error, "structure"));
  }
  try {
    animation = parseAnimation(value.animation);
  } catch (error) {
    issues.push(...schemaIssuesWithPrefix(error, "animation"));
  }
  if (issues.length > 0 || !structure || !animation) throw new SchemaError(issues);
  return { version: 1, structure, animation };
}

function schemaIssuesWithPrefix(error: unknown, prefix: string): string[] {
  if (error instanceof SchemaError) return error.issues.map((issue) => `${prefix}.${issue}`);
  return [`${prefix}.${error instanceof Error ? error.message : String(error)}`];
}

export function relationPathToSvgPath(
  path: RelationPath,
  canvas: { width: number; height: number } = { width: 1920, height: 1080 },
): string {
  const x = (value: number) => formatCoordinate((value / NORMALIZED_SIZE) * canvas.width);
  const y = (value: number) => formatCoordinate((value / NORMALIZED_SIZE) * canvas.height);

  return path.commands
    .map((command) => {
      switch (command.type) {
        case "M":
        case "L":
          return `${command.type} ${x(command.x)} ${y(command.y)}`;
        case "Q":
          return `Q ${x(command.cx)} ${y(command.cy)} ${x(command.x)} ${y(command.y)}`;
        case "C":
          return `C ${x(command.c1x)} ${y(command.c1y)} ${x(command.c2x)} ${y(command.c2y)} ${x(command.x)} ${y(command.y)}`;
      }
    })
    .join(" ");
}

function formatCoordinate(value: number): string {
  return Number(value.toFixed(3)).toString();
}

export function createEmptyStructure(): StructureDocument {
  return {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    backgroundAsset: REQUIRED_BACKGROUND_ASSET,
    diagramType: "freeform",
    elements: [],
  };
}

export function createEmptyAnimation(): AnimationDocument {
  return {
    version: 1,
    completeAtMs: MAX_ANIMATION_MS,
    holdUntilMs: DEFAULT_HOLD_UNTIL_MS,
    items: [],
  };
}

export function createEmptyImagePlan(): ImagePlanDocument {
  return {
    version: 1,
    structure: createEmptyStructure(),
    animation: createEmptyAnimation(),
  };
}
