import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {resolveRemotionBinaries} from "../src/media/binaries";
import {resolveProjectPaths} from "../src/media/paths";
import {verifyVideoSet} from "../src/media/verify";

export type VerifyCliOptions = {
  rootDir: string;
  intermediate: string;
  final: string;
};

const readFlags = (args: string[]): Map<string, string> => {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (!arg.startsWith("--")) throw new Error(`Unknown argument: ${arg}`);
    const equals = arg.indexOf("=");
    if (equals > 2) {
      values.set(arg.slice(2, equals), arg.slice(equals + 1));
      continue;
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value.`);
    values.set(arg.slice(2), value);
    index += 1;
  }
  return values;
};

export const parseVerifyArgs = (args: string[], cwd = process.cwd()): VerifyCliOptions => {
  const flags = readFlags(args);
  const unknown = [...flags.keys()].filter(
    (flag) => !["root", "project", "intermediate", "final"].includes(flag),
  );
  if (unknown.length > 0) throw new Error(`Unknown argument: --${unknown[0]}`);
  const rootDir = resolve(flags.get("root") ?? cwd);
  const projectId = flags.get("project");
  if (projectId) {
    if (flags.has("intermediate") || flags.has("final")) {
      throw new Error("Use either --project or --intermediate/--final, not both.");
    }
    const paths = resolveProjectPaths(projectId, rootDir);
    return {
      rootDir,
      intermediate: paths.intermediateVideo,
      final: paths.finalVideo,
    };
  }
  const intermediate = flags.get("intermediate");
  const final = flags.get("final");
  if (!intermediate || !final) {
    throw new Error(
      "Usage: npm run codex:verify -- --project <id> (or --intermediate <mov> --final <mp4>)",
    );
  }
  return {
    rootDir,
    intermediate: resolve(rootDir, intermediate),
    final: resolve(rootDir, final),
  };
};

export const main = async (args = process.argv.slice(2)): Promise<void> => {
  const options = parseVerifyArgs(args);
  const binaries = resolveRemotionBinaries(options.rootDir);
  const report = await verifyVideoSet({
    ffprobe: binaries.ffprobe,
    ffmpeg: binaries.ffmpeg,
    intermediate: options.intermediate,
    final: options.final,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
};

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
