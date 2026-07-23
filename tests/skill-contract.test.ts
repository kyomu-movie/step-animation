import {readFile} from "node:fs/promises";
import path from "node:path";
import {beforeAll, describe, expect, it} from "vitest";

const skillPath = path.resolve(
  "plugins/step-animation/skills/step-video/SKILL.md",
);
const stylePath = path.resolve(
  "plugins/step-animation/skills/step-video/references/style-and-schema.md",
);
const approvedRulePath = path.resolve("learning_rule/approved/visual-style.md");

describe("generation skill visual contract", () => {
  let skill = "";
  let style = "";
  let approvedRule = "";

  beforeAll(async () => {
    [skill, style, approvedRule] = await Promise.all([
      readFile(skillPath, "utf8"),
      readFile(stylePath, "utf8"),
      readFile(approvedRulePath, "utf8"),
    ]);
  });

  it("makes white and chalk red the default while keeping blue and yellow subordinate", () => {
    expect(skill).toContain("Apply the reference palette hierarchy");
    expect(style).toContain("white `#f9f9f9` plus chalk red `#CF6767`");
    expect(style).toContain("chalk red is the main accent");
    expect(style).toContain("Secondary color: chalk blue `#68a9cf`");
    expect(style).toContain("Exceptional optional color: chalk yellow `#FFCE1F`");
    expect(style).toContain("omit it by default");
    expect(approvedRule).toContain("Treat chalk red as the primary accent");
  });

  it("requires pictogram people and diagram-specific arrow behavior", () => {
    expect(skill).toContain("render every human figure as a pictogram");
    expect(style).toContain("every person or group must be a simple flat pictogram");
    expect(style).toContain("`comparison`");
    expect(style).toContain("never use an arrow");
    expect(style).toContain("`flow`: use at least one directional arrow");
    expect(style).toContain("`cycle`: use one curved relation arrow per node");
    expect(approvedRule).toContain("Use no arrows in comparison or parallel layouts");
  });

  it("plans layout before image generation and synchronizes icon-text reveals", () => {
    expect(skill).toContain("Before any image generation");
    expect(skill).toContain("codex:validate-plan");
    expect(skill).toContain("the same `syncGroup`, `order`, `delayMs`, and `durationMs`");
    expect(style).toContain("make `image-plan.json` the private source of truth");
    expect(style).toContain("icon and text start and finish fading at the same frames");
    expect(approvedRule).toContain("Create and validate `image-plan.json` before image generation");
    expect(approvedRule).toContain("Fade each icon and its corresponding label or supporting text simultaneously");
  });

  it("uses a main-only cached rule snapshot before planning", () => {
    expect(skill).toContain("rules.rulesDirectory");
    expect(skill).toContain("offline-cache");
    expect(skill).toContain("rule-only update never requires a plugin update");
    expect(style).toContain("snapshot of GitHub `main`");
  });
  it("protects the required background path from Windows mojibake", () => {
    expect(skill).toContain("exact Unicode background path `items/黒板.png`");
    expect(style).toContain("exact Unicode string `items/黒板.png`");
    expect(style).toContain("reread the file with explicit UTF-8");
  });
});
