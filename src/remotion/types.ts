export type NormalizedBox = {x: number; y: number; width: number; height: number};

export type RelationCommand =
  | {type: "M" | "L"; x: number; y: number}
  | {type: "Q"; cx: number; cy: number; x: number; y: number}
  | {
      type: "C";
      c1x: number;
      c1y: number;
      c2x: number;
      c2y: number;
      x: number;
      y: number;
    };

export type RelationPath = {
  strokeWidth: number;
  color: string;
  commands: RelationCommand[];
};

export type StructureElement = {
  id: string;
  label: string;
  kind: "text" | "icon" | "arrow";
  textRole?: "title" | "label" | "supporting";
  syncGroup?: string;
  box: NormalizedBox;
  textStyle?: {
    fontWeight: 700 | 900;
    fontSize: number;
    letterSpacing?: number;
    lineHeight?: number;
    color: "#f9f9f9" | "#030303" | "#CF6767" | "#FFCE1F" | "#68a9cf";
    align: "left" | "center" | "right";
  };
  asset?: string;
  connectsTo?: string[];
  relationPath?: RelationPath;
};

export type StructureJson = {
  version: 1;
  canvas: {width: 1920; height: 1080};
  backgroundAsset: "items/黒板.png";
  diagramType: "flow" | "cycle" | "comparison" | "steps" | "freeform";
  elements: StructureElement[];
};

export type AnimationItem = {
  elementId: string;
  syncGroup?: string;
  order: number;
  delayMs: number;
  durationMs: number;
  motion: "fade" | "draw";
};

export type AnimationJson = {
  version: 1;
  completeAtMs: 10_000;
  holdUntilMs: 16_000;
  items: AnimationItem[];
};

export type StepAnimationProps = {
  structure: StructureJson;
  animation: AnimationJson;
  backgroundDataUrl: string;
  generatedImageDataUrl: string;
  assetDataUrls: Record<string, string>;
};
