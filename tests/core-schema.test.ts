import { describe, expect, it } from "vitest";
import type { AnimationDocument, StructureDocument } from "../src/core/schema.js";
import { parseAnimation, parseStructure, VISUAL_PALETTE } from "../src/core/schema.js";
import { validateProjectDocuments } from "../src/core/validate.js";

const baseStructure = (): StructureDocument => ({
  version: 1,
  canvas: { width: 1920, height: 1080 },
  backgroundAsset: "items/黒板.png",
  diagramType: "flow",
  elements: [
    {
      id: "title",
      label: "配信の流れ",
      kind: "text",
      box: { x: 100, y: 100, width: 300, height: 100 },
      textStyle: { fontWeight: 900, fontSize: 64, color: "#f9f9f9", align: "center" },
    },
    {
      id: "camera",
      label: "カメラ",
      kind: "icon",
      box: { x: 550, y: 100, width: 150, height: 150 },
    },
    {
      id: "relation",
      label: "つながり",
      kind: "arrow",
      box: { x: 380, y: 120, width: 180, height: 80 },
      connectsTo: ["title", "camera"],
      relationPath: {
        strokeWidth: 8,
        color: "#CF6767",
        commands: [
          { type: "M", x: 380, y: 160 },
          { type: "L", x: 440, y: 160 },
        ],
      },
    },
  ],
});

const baseAnimation = (): AnimationDocument => ({
  version: 1,
  completeAtMs: 10_000,
  holdUntilMs: 16_000,
  items: [
    { elementId: "title", order: 0, delayMs: 0, durationMs: 800, motion: "fade" },
    { elementId: "relation", order: 1, delayMs: 800, durationMs: 700, motion: "draw" },
    { elementId: "camera", order: 2, delayMs: 1500, durationMs: 800, motion: "fade" },
  ],
});

describe("lean project schema", () => {
  it("exposes the approved visual color roles without removing optional yellow", () => {
    expect(VISUAL_PALETTE).toEqual({
      white: "#f9f9f9",
      black: "#030303",
      primaryAccent: "#CF6767",
      secondaryAccent: "#68a9cf",
      optionalAccent: "#FFCE1F",
    });
  });

  it("accepts the fixed 10s animation and final hold", async () => {
    expect(parseStructure(baseStructure()).elements).toHaveLength(3);
    expect(parseAnimation(baseAnimation()).completeAtMs).toBe(10_000);
    const report = await validateProjectDocuments(baseStructure(), baseAnimation());
    expect(report).toMatchObject({ ok: true });
  });

  it("rejects unknown colors and non-fixed timing", () => {
    const structure = baseStructure() as unknown as Record<string, unknown>;
    const elements = structure.elements as Array<Record<string, unknown>>;
    (elements[2].relationPath as Record<string, unknown>).color = "#ffffff";
    expect(() => parseStructure(structure)).toThrow(/color must be one of/);

    const animation = { ...baseAnimation(), completeAtMs: 9_999 };
    expect(() => parseAnimation(animation)).toThrow(/exactly 10000/);
  });

  it("detects duplicate IDs, missing final elements, wrong motion, and >10s items", async () => {
    const structure = baseStructure();
    structure.elements[1].id = "title";
    const animation = baseAnimation();
    animation.items = [
      { elementId: "title", order: 0, delayMs: 9_500, durationMs: 700, motion: "draw" },
      { elementId: "title", order: 1, delayMs: 100, durationMs: 200, motion: "fade" },
    ];
    const report = await validateProjectDocuments(structure, animation);
    expect(report.ok).toBe(false);
    expect(report.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "element.duplicate",
        "animation.duplicate",
        "animation.motion",
        "animation.too-long",
        "animation.missing",
      ]),
    );
  });

  it("requires equal-angle nodes and a closed set of curved cycle arrows", async () => {
    const cycle = cycleStructure();
    const animation: AnimationDocument = {
      version: 1,
      completeAtMs: 10_000,
      holdUntilMs: 16_000,
      items: cycle.elements.map((element, order) => ({
        elementId: element.id,
        order,
        delayMs: order * 500,
        durationMs: 400,
        motion: element.kind === "arrow" ? "draw" : "fade",
      })),
    };
    expect((await validateProjectDocuments(cycle, animation)).ok).toBe(true);

    cycle.elements[2].box.x = 430;
    cycle.elements[4].relationPath!.commands = [
      { type: "M", x: 700, y: 680 },
      { type: "L", x: 300, y: 680 },
    ];
    const invalid = await validateProjectDocuments(cycle, animation);
    expect(invalid.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["cycle.angle", "cycle.curve"]),
    );
  });

  it("forbids arrows in comparisons and requires arrows in flows", async () => {
    const comparison = baseStructure();
    comparison.diagramType = "comparison";
    const comparisonAnimation = baseAnimation();
    expect(
      (await validateProjectDocuments(comparison, comparisonAnimation)).issues.map(
        (issue) => issue.code,
      ),
    ).toContain("comparison.arrow-forbidden");

    const parallel = baseStructure();
    parallel.diagramType = "comparison";
    parallel.elements = parallel.elements.filter((element) => element.kind !== "arrow");
    const parallelAnimation = baseAnimation();
    parallelAnimation.items = parallelAnimation.items.filter(
      (item) => item.elementId !== "relation",
    );
    expect((await validateProjectDocuments(parallel, parallelAnimation)).ok).toBe(true);

    const flow = baseStructure();
    flow.elements = flow.elements.filter((element) => element.kind !== "arrow");
    const flowAnimation = baseAnimation();
    flowAnimation.items = flowAnimation.items.filter((item) => item.elementId !== "relation");
    expect(
      (await validateProjectDocuments(flow, flowAnimation)).issues.map((issue) => issue.code),
    ).toContain("flow.arrow-required");
  });
});

function cycleStructure(): StructureDocument {
  const nodes = [
    { id: "n1", box: { x: 450, y: 150, width: 100, height: 100 } },
    { id: "n2", box: { x: 710, y: 600, width: 100, height: 100 } },
    { id: "n3", box: { x: 190, y: 600, width: 100, height: 100 } },
  ].map((node) => ({ ...node, label: node.id, kind: "icon" as const }));
  const arrows: StructureDocument["elements"] = [
    {
      id: "a12",
      label: "1から2",
      kind: "arrow",
      box: { x: 500, y: 200, width: 280, height: 420 },
      connectsTo: ["n1", "n2"],
      relationPath: {
        strokeWidth: 8,
        color: "#CF6767",
        commands: [{ type: "M", x: 500, y: 250 }, { type: "Q", cx: 700, cy: 300, x: 730, y: 600 }],
      },
    },
    {
      id: "a23",
      label: "2から3",
      kind: "arrow",
      box: { x: 250, y: 620, width: 500, height: 230 },
      connectsTo: ["n2", "n3"],
      relationPath: {
        strokeWidth: 8,
        color: "#CF6767",
        commands: [{ type: "M", x: 700, y: 680 }, { type: "Q", cx: 500, cy: 850, x: 300, y: 680 }],
      },
    },
    {
      id: "a31",
      label: "3から1",
      kind: "arrow",
      box: { x: 240, y: 200, width: 280, height: 420 },
      connectsTo: ["n3", "n1"],
      relationPath: {
        strokeWidth: 8,
        color: "#CF6767",
        commands: [{ type: "M", x: 270, y: 600 }, { type: "Q", cx: 300, cy: 300, x: 500, y: 250 }],
      },
    },
  ];
  return {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    backgroundAsset: "items/黒板.png",
    diagramType: "cycle",
    elements: [...nodes, ...arrows],
  };
}
