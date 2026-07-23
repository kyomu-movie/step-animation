import { describe, expect, it } from "vitest";
import {
  projectDocumentsFromImagePlan,
  validateImagePlanDocument,
} from "../src/core/image-plan.js";
import {
  parseImagePlan,
  type ImagePlanDocument,
} from "../src/core/schema.js";

const validPlan = (): ImagePlanDocument => ({
  version: 1,
  structure: {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    backgroundAsset: "items/黒板.png",
    diagramType: "comparison",
    elements: [
      {
        id: "title",
        label: "並列テスト",
        kind: "text",
        textRole: "title",
        box: { x: 150, y: 60, width: 700, height: 120 },
        textStyle: {
          fontWeight: 900,
          fontSize: 72,
          color: "#CF6767",
          align: "center",
        },
      },
      {
        id: "left_icon",
        label: "左側ピクトグラム",
        kind: "icon",
        syncGroup: "pair-left",
        box: { x: 180, y: 350, width: 140, height: 180 },
      },
      {
        id: "left_text",
        label: "ゲーム",
        kind: "text",
        textRole: "label",
        syncGroup: "pair-left",
        box: { x: 160, y: 580, width: 180, height: 90 },
        textStyle: {
          fontWeight: 700,
          fontSize: 30,
          letterSpacing: 2,
          lineHeight: 1.35,
          color: "#f9f9f9",
          align: "center",
        },
      },
      {
        id: "right_icon",
        label: "右側ピクトグラム",
        kind: "icon",
        syncGroup: "pair-right",
        box: { x: 680, y: 350, width: 140, height: 180 },
      },
      {
        id: "right_text",
        label: "パソコン",
        kind: "text",
        textRole: "label",
        syncGroup: "pair-right",
        box: { x: 660, y: 580, width: 180, height: 90 },
        textStyle: {
          fontWeight: 700,
          fontSize: 30,
          letterSpacing: 2,
          lineHeight: 1.35,
          color: "#f9f9f9",
          align: "center",
        },
      },
    ],
  },
  animation: {
    version: 1,
    completeAtMs: 10_000,
    holdUntilMs: 16_000,
    items: [
      { elementId: "title", order: 0, delayMs: 0, durationMs: 600, motion: "fade" },
      {
        elementId: "left_icon",
        syncGroup: "pair-left",
        order: 1,
        delayMs: 1_000,
        durationMs: 600,
        motion: "fade",
      },
      {
        elementId: "left_text",
        syncGroup: "pair-left",
        order: 1,
        delayMs: 1_000,
        durationMs: 600,
        motion: "fade",
      },
      {
        elementId: "right_icon",
        syncGroup: "pair-right",
        order: 2,
        delayMs: 2_000,
        durationMs: 600,
        motion: "fade",
      },
      {
        elementId: "right_text",
        syncGroup: "pair-right",
        order: 2,
        delayMs: 2_000,
        durationMs: 600,
        motion: "fade",
      },
    ],
  },
});

describe("pre-image JSON plan", () => {
  it("accepts a spaced title and synchronized icon-text groups", async () => {
    const report = await validateImagePlanDocument(validPlan());
    expect(report.ok).toBe(true);
  }, 30_000);

  it("rejects title overlap and text that cannot fit its box", async () => {
    const overlap = validPlan();
    overlap.structure.elements[1].box.y = 150;
    expect(
      (await validateImagePlanDocument(overlap)).issues.map((issue) => issue.code),
    ).toContain("plan.element-spacing");

    const overflow = validPlan();
    overflow.structure.elements[0].box.width = 100;
    expect(
      (await validateImagePlanDocument(overflow)).issues.map((issue) => issue.code),
    ).toContain("plan.text-fit");
  });

  it("rejects staggered icon and text timing", async () => {
    const plan = validPlan();
    plan.animation.items.find((item) => item.elementId === "left_text")!.delayMs = 1_100;
    expect(
      (await validateImagePlanDocument(plan)).issues.map((issue) => issue.code),
    ).toContain("animation.sync-group-timing");
  });

  it("enforces the shared YouTube safe area and label style", async () => {
    const unsafe = validPlan();
    unsafe.structure.elements[0].box.y = 49;
    expect(
      (await validateImagePlanDocument(unsafe)).issues.map((issue) => issue.code),
    ).toContain("plan.safe-area");

    const inconsistentLabel = validPlan();
    inconsistentLabel.structure.elements.find((element) => element.id === "left_text")!.textStyle!.fontSize = 31;
    expect(
      (await validateImagePlanDocument(inconsistentLabel)).issues.map((issue) => issue.code),
    ).toContain("global.label-style");
  });

  it("enforces shared arrow styling and flow-arrow geometry", async () => {
    const plan = validPlan();
    plan.structure.diagramType = "flow";
    plan.structure.elements.push({
      id: "arrow",
      label: "flow relation",
      kind: "arrow",
      box: { x: 420, y: 460, width: 60, height: 60 },
      connectsTo: ["left_icon", "right_icon"],
      relationPath: {
        strokeWidth: 8,
        color: "#CF6767",
        commands: [
          { type: "M", x: 420, y: 490 },
          { type: "L", x: 480, y: 490 },
        ],
      },
    });
    plan.animation.items.push({
      elementId: "arrow",
      order: 3,
      delayMs: 3_000,
      durationMs: 500,
      motion: "draw",
    });
    expect((await validateImagePlanDocument(plan)).ok).toBe(true);

    plan.structure.elements.find((element) => element.id === "arrow")!.relationPath!.commands[1] = {
      type: "L",
      x: 481,
      y: 490,
    };
    expect(
      (await validateImagePlanDocument(plan)).issues.map((issue) => issue.code),
    ).toContain("flow.arrow-geometry");
  });

  it("requires every icon to declare its corresponding text group", async () => {
    const plan = validPlan();
    delete plan.structure.elements.find((element) => element.id === "left_icon")!.syncGroup;
    delete plan.animation.items.find((item) => item.elementId === "left_icon")!.syncGroup;
    expect(
      (await validateImagePlanDocument(plan)).issues.map((issue) => issue.code),
    ).toContain("plan.icon-sync-group");
  });

  it("validates tracking ranges and derives asset-free project documents", () => {
    const plan = validPlan();
    plan.structure.elements[0].asset = "layers/title.png";
    const parsed = parseImagePlan(plan);
    expect(projectDocumentsFromImagePlan(parsed).structure.elements[0].asset).toBeUndefined();

    const invalid = validPlan() as unknown as Record<string, unknown>;
    const structure = (invalid.structure as Record<string, unknown>).elements as Array<Record<string, unknown>>;
    (structure[0].textStyle as Record<string, unknown>).letterSpacing = 41;
    expect(() => parseImagePlan(invalid)).toThrow(/letterSpacing/);
  });
});
