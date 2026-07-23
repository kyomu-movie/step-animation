import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createNewProject, formatTokyoProjectDate } from "../src/core/project.js";
import {
  advanceApprovedGate,
  approvalIsCurrent,
  beginProjectStep,
  completeProjectStep,
  createProjectState,
  recordApproval,
  requestRevision,
} from "../src/core/state.js";

const temporaryDirectories: string[] = [];
const hash = (character: string) => character.repeat(64);

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("project IDs", () => {
  it("uses the Asia/Tokyo date and a two-digit sequence", async () => {
    const instant = new Date("2026-07-21T15:00:00.000Z");
    expect(formatTokyoProjectDate(instant)).toBe("260722");
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), "step-core-"));
    temporaryDirectories.push(workspaceRoot);

    const first = await createNewProject({ workspaceRoot, now: instant });
    const second = await createNewProject({ workspaceRoot, now: instant });
    expect(first.id).toBe("260722_01");
    expect(second.id).toBe("260722_02");
    expect(first.paths.privateDir).toBe(
      path.join(workspaceRoot, "export", "260722_01", "260722_01_構造"),
    );
    expect(first.paths.projectState.endsWith("project.json")).toBe(true);
    await expect(access(first.paths.imagePlan)).resolves.toBeUndefined();
  });
});

describe("workflow state", () => {
  it("returns cached OK without changing the revision", () => {
    let state = createProjectState("260722_01", new Date("2026-07-22T00:00:00Z"));
    const begin = beginProjectStep(state, "image_generating", hash("a"), undefined);
    state = completeProjectStep(begin.state, "image_generating", hash("b"));

    const repeated = beginProjectStep(state, "image_generating", hash("a"), hash("b"));
    expect(repeated.cached).toBe(true);
    expect(repeated.state.revision).toBe(1);
    expect(repeated.state.stage).toBe("image_review");
  });

  it("requires an explicit approval before the next processing step", () => {
    let state = createProjectState("260722_01");
    state = completeProjectStep(
      beginProjectStep(state, "image_generating", hash("a"), undefined).state,
      "image_generating",
      hash("b"),
    );
    expect(() =>
      beginProjectStep(state, "structure_extracting", hash("c"), undefined),
    ).toThrow(/explicitly approved/);

    state = recordApproval(state, "image", hash("d"));
    expect(state.stage).toBe("image_review");
    state = advanceApprovedGate(state, "image", hash("d"));
    expect(state.stage).toBe("structure_extracting");
    expect(beginProjectStep(state, "structure_extracting", hash("c"), undefined).cached).toBe(false);
  });

  it("invalidates only the changed gate and downstream approvals", () => {
    let state = createProjectState("260722_01");
    state = completeProjectStep(
      beginProjectStep(state, "image_generating", hash("a"), undefined).state,
      "image_generating",
      hash("b"),
    );
    state = advanceApprovedGate(
      recordApproval(state, "image", hash("c")),
      "image",
      hash("c"),
    );
    state = completeProjectStep(
      beginProjectStep(state, "structure_extracting", hash("d"), undefined).state,
      "structure_extracting",
      hash("e"),
    );
    state = recordApproval(state, "structure", hash("f"));

    const revised = requestRevision(state, "structure_extracting");
    expect(revised.revision).toBe(2);
    expect(revised.status).toBe("retry");
    expect(revised.approvals.image).toBeDefined();
    expect(revised.approvals.image?.revision).toBe(2);
    expect(revised.approvals.structure).toBeUndefined();
    expect(revised.steps.image_generating?.status).toBe("ok");
    expect(revised.steps.structure_extracting?.status).toBe("invalidated");
  });

  it("invalidates a stale output but does not revise a technical retry", () => {
    let state = createProjectState("260722_01");
    state = completeProjectStep(
      beginProjectStep(state, "image_generating", hash("a"), undefined).state,
      "image_generating",
      hash("b"),
    );
    state = recordApproval(state, "image", hash("c"));
    const stale = beginProjectStep(state, "image_generating", hash("a"), hash("z"));
    expect(stale.cached).toBe(false);
    expect(stale.state.revision).toBe(2);
    expect(stale.state.approvals.image).toBeUndefined();
    expect(stale.state.status).toBe("processing");
  });

  it("records the fourth OK before owner-review advancement", () => {
    const state = {
      ...createProjectState("260722_01"),
      status: "review" as const,
      stage: "rule_review" as const,
    };
    const approved = recordApproval(state, "rule", hash("f"));
    expect(approved.stage).toBe("rule_review");
    expect(approvalIsCurrent(approved, "rule", hash("f"))).toBe(true);
    const advanced = advanceApprovedGate(approved, "rule", hash("f"));
    expect(advanced.stage).toBe("owner_review_pending");
    expect(advanced.status).toBe("review");
  });
});
