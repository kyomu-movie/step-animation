import {join} from "node:path";
import {describe, expect, it} from "vitest";
import {parseTopLevelBoxes} from "../src/media/mp4";
import {resolveProjectPaths} from "../src/media/paths";

const box = (type: string, payloadBytes = 0): Buffer => {
  const output = Buffer.alloc(8 + payloadBytes);
  output.writeUInt32BE(output.length, 0);
  output.write(type, 4, 4, "ascii");
  return output;
};

describe("media paths and container parser", () => {
  it("derives the private structure and both video paths from the canonical core paths", () => {
    const root = join(process.cwd(), "fixture-root");
    const paths = resolveProjectPaths("260722_01", root);
    expect(paths.structureDir).toBe(join(root, "export", "260722_01", "260722_01_構造"));
    expect(paths.intermediateVideo).toBe(
      join(root, "export", "260722_01", "260722_01_intermediate.mov"),
    );
    expect(paths.finalVideo).toBe(join(root, "export", "260722_01", "260722_01.mp4"));
    expect(paths.background).toBe(join(root, "items", "黒板.png"));
  });

  it("rejects project ids outside yymmdd_xx", () => {
    expect(() => resolveProjectPaths("../escape", process.cwd())).toThrow(/Invalid project ID/u);
  });

  it("walks top-level MP4 boxes without matching payload text", () => {
    const parsed = parseTopLevelBoxes(
      Buffer.concat([box("ftyp", 16), box("moov", 4), box("mdat", 32)]),
    );
    expect(parsed.map(({type}) => type)).toEqual(["ftyp", "moov", "mdat"]);
    expect(parsed[1]?.offset).toBe(24);
  });

  it("rejects truncated boxes", () => {
    const broken = box("mdat");
    broken.writeUInt32BE(99, 0);
    expect(() => parseTopLevelBoxes(broken)).toThrow(/Invalid mdat box/u);
  });
});
