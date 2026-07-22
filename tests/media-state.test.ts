import { describe, expect, it } from "vitest";
import {
  isRenderStartAllowed,
  shouldAttemptIntermediateReuse,
  tryVerifyReusableIntermediate,
} from "../src/media/render";
import {
  beginProjectStep,
  failProjectStep,
  createProjectState,
} from "../src/core/state.js";

const hex = (character: string) => character.repeat(64);

describe("render retry state", () => {
  it("allows a failed rendering stage to restart without a separate retry command", () => {
    const initial = {
      ...createProjectState("260722_01"),
      stage: "rendering" as const,
      status: "processing" as const,
    };
    const processing = beginProjectStep(initial, "rendering", hex("a"), undefined).state;
    const failed = failProjectStep(processing, "rendering", new Error("temporary encoder error"));
    expect(failed).toMatchObject({ stage: "rendering", status: "failed" });
    expect(isRenderStartAllowed(failed)).toBe(true);

    const restarted = beginProjectStep(failed, "rendering", hex("a"), undefined);
    expect(restarted.cached).toBe(false);
    expect(restarted.state).toMatchObject({ stage: "rendering", status: "processing", revision: 1 });
  });

  it("does not allow failed states from an earlier workflow stage", () => {
    expect(isRenderStartAllowed({ stage: "structure_extracting", status: "failed" })).toBe(false);
  });

  it("reuses an intermediate only for the same failed render input and revision", () => {
    const initial = {
      ...createProjectState("260722_01"),
      stage: "rendering" as const,
      status: "processing" as const,
    };
    const processing = beginProjectStep(initial, "rendering", hex("a"), undefined).state;
    const failed = failProjectStep(processing, "rendering", new Error("final verification failed"));

    expect(shouldAttemptIntermediateReuse(failed, hex("a"), true)).toBe(true);
    expect(shouldAttemptIntermediateReuse(failed, hex("b"), true)).toBe(false);
    expect(shouldAttemptIntermediateReuse(failed, hex("a"), false)).toBe(false);
    expect(
      shouldAttemptIntermediateReuse(
        {...failed, revision: failed.revision + 1},
        hex("a"),
        true,
      ),
    ).toBe(false);
  });

  it("falls back to rendering when intermediate verification fails", async () => {
    await expect(tryVerifyReusableIntermediate(async () => "verified")).resolves.toBe("verified");
    await expect(
      tryVerifyReusableIntermediate(async () => {
        throw new Error("truncated ProRes");
      }),
    ).resolves.toBeUndefined();
  });
});
