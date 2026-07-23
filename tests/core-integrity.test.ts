import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { approvalArtifactFiles, hashApprovalArtifact } from "../src/core/approval.js";
import {
  structureExtractionInputHash,
  structureExtractionOutputFiles,
} from "../src/core/integrity.js";
import { writeJsonFile } from "../src/core/json.js";
import { pathsForProject } from "../src/core/paths.js";
import type { AnimationDocument, StructureDocument } from "../src/core/schema.js";
import {
  advanceApprovedGate,
  beginProjectStep,
  completeProjectStep,
  createProjectState,
  recordApproval,
} from "../src/core/state.js";

const temporaryDirectories: string[] = [];
const hex = (character: string) => character.repeat(64);

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("approval and extraction integrity", () => {
  it("hashes the foreground together with the image-review composite", async () => {
    const fixture = await createFixture();
    expect(await approvalArtifactFiles(fixture.paths, "image")).toEqual([
      fixture.paths.foreground,
      fixture.paths.imageReview,
    ]);
    const before = await hashApprovalArtifact(fixture.paths, "image");
    await writeFile(fixture.paths.foreground, "changed-foreground");
    expect(await hashApprovalArtifact(fixture.paths, "image")).not.toBe(before);
  });

  it("adds the immutable pre-image plan to new image approvals", async () => {
    const fixture = await createFixture();
    await writeJsonFile(fixture.paths.imagePlan, {
      version: 1,
      structure: fixture.structure,
      animation: fixture.animation,
    });
    expect(await approvalArtifactFiles(fixture.paths, "image")).toEqual([
      fixture.paths.foreground,
      fixture.paths.imageReview,
      fixture.paths.imagePlan,
    ]);
    const before = await hashApprovalArtifact(fixture.paths, "image");
    await writeJsonFile(fixture.paths.structure, {
      ...fixture.structure,
      elements: fixture.structure.elements.map((element) => ({
        ...element,
        asset: `layers/${element.id}.png`,
      })),
    });
    expect(await hashApprovalArtifact(fixture.paths, "image")).toBe(before);
    await writeFile(fixture.paths.imagePlan, "changed-plan");
    expect(await hashApprovalArtifact(fixture.paths, "image")).not.toBe(before);
  });

  it("includes every canonical layer PNG, arrow SVG, and preview in structure approval", async () => {
    const fixture = await createFixture();
    const artifacts = await approvalArtifactFiles(fixture.paths, "structure");
    expect(artifacts).toEqual(
      expect.arrayContaining([
        path.join(fixture.paths.layersDir, "icon.png"),
        path.join(fixture.paths.layersDir, "arrow.png"),
        path.join(fixture.paths.layersDir, "arrow.svg"),
        path.join(fixture.paths.previewsDir, "arrow.png"),
      ]),
    );
    expect(structureExtractionOutputFiles(fixture.paths, fixture.structure)).toEqual(
      expect.arrayContaining(artifacts.filter((file) => file !== fixture.paths.animation)),
    );

    const before = await hashApprovalArtifact(fixture.paths, "structure");
    await writeFile(path.join(fixture.paths.layersDir, "arrow.svg"), "swapped-svg");
    expect(await hashApprovalArtifact(fixture.paths, "structure")).not.toBe(before);
  });

  it("makes animation-only edits invalidate and recomplete structure extraction", async () => {
    const fixture = await createFixture();
    const firstInput = await structureExtractionInputHash(fixture.paths, fixture.structure);
    const changedAnimation: AnimationDocument = {
      ...fixture.animation,
      items: fixture.animation.items.map((item, index) =>
        index === 0 ? { ...item, durationMs: item.durationMs + 100 } : item,
      ),
    };
    await writeJsonFile(fixture.paths.animation, changedAnimation);
    const secondInput = await structureExtractionInputHash(fixture.paths, fixture.structure);
    expect(secondInput).not.toBe(firstInput);

    let state = createProjectState(fixture.paths.projectId);
    state = completeProjectStep(
      beginProjectStep(state, "image_generating", hex("a"), undefined).state,
      "image_generating",
      hex("b"),
    );
    state = advanceApprovedGate(
      recordApproval(state, "image", hex("c")),
      "image",
      hex("c"),
    );
    state = completeProjectStep(
      beginProjectStep(state, "structure_extracting", firstInput, undefined).state,
      "structure_extracting",
      hex("d"),
    );
    expect(state.stage).toBe("structure_review");

    const revised = beginProjectStep(state, "structure_extracting", secondInput, hex("d"));
    expect(revised.cached).toBe(false);
    expect(revised.state.revision).toBe(2);
    expect(revised.state.stage).toBe("structure_extracting");
    expect(
      completeProjectStep(revised.state, "structure_extracting", hex("e")).stage,
    ).toBe("structure_review");
  });
});

async function createFixture(): Promise<{
  paths: ReturnType<typeof pathsForProject>;
  structure: StructureDocument;
  animation: AnimationDocument;
}> {
  const root = await mkdtemp(path.join(tmpdir(), "step-integrity-"));
  temporaryDirectories.push(root);
  const paths = pathsForProject(root, "260722_01");
  await Promise.all([
    mkdir(paths.privateDir, { recursive: true }),
    mkdir(paths.layersDir, { recursive: true }),
    mkdir(paths.previewsDir, { recursive: true }),
    mkdir(path.dirname(paths.background), { recursive: true }),
  ]);
  const structure: StructureDocument = {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    backgroundAsset: "items/黒板.png",
    diagramType: "flow",
    elements: [
      {
        id: "icon",
        label: "機材",
        kind: "icon",
        box: { x: 100, y: 100, width: 150, height: 150 },
        asset: "layers/icon.png",
      },
      {
        id: "arrow",
        label: "接続",
        kind: "arrow",
        box: { x: 250, y: 130, width: 250, height: 100 },
        asset: "layers/arrow.png",
        connectsTo: ["icon"],
        relationPath: {
          strokeWidth: 8,
          color: "#CF6767",
          commands: [
            { type: "M", x: 250, y: 180 },
            { type: "L", x: 500, y: 180 },
          ],
        },
      },
    ],
  };
  const animation: AnimationDocument = {
    version: 1,
    completeAtMs: 10_000,
    holdUntilMs: 16_000,
    items: [
      { elementId: "icon", order: 0, delayMs: 0, durationMs: 500, motion: "fade" },
      { elementId: "arrow", order: 1, delayMs: 500, durationMs: 500, motion: "draw" },
    ],
  };
  await Promise.all([
    writeJsonFile(paths.structure, structure),
    writeJsonFile(paths.animation, animation),
    writeFile(paths.foreground, "foreground"),
    writeFile(paths.imageReview, "image-review"),
    writeFile(paths.generatedImage, "generated-image"),
    writeFile(paths.contactSheet, "contact-sheet"),
    writeFile(paths.background, "background"),
    writeFile(path.join(paths.layersDir, "icon.png"), "icon-png"),
    writeFile(path.join(paths.layersDir, "arrow.png"), "arrow-png"),
    writeFile(path.join(paths.layersDir, "arrow.svg"), "arrow-svg"),
    writeFile(path.join(paths.previewsDir, "arrow.png"), "arrow-preview"),
  ]);
  return { paths, structure, animation };
}
