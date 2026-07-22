import {existsSync, readdirSync} from "node:fs";
import {basename, join, resolve} from "node:path";

export type RemotionBinaries = {
  directory: string;
  ffmpeg: string;
  ffprobe: string;
};

const executableName = (name: "ffmpeg" | "ffprobe"): string =>
  process.platform === "win32" ? `${name}.exe` : name;

const compositorPackageName = (): string => {
  if (process.platform === "win32" && process.arch === "x64") {
    return "compositor-win32-x64-msvc";
  }
  if (process.platform === "darwin" && (process.arch === "x64" || process.arch === "arm64")) {
    return `compositor-darwin-${process.arch}`;
  }
  if (process.platform === "linux" && (process.arch === "x64" || process.arch === "arm64")) {
    const report = process.report?.getReport() as
      | {header?: {glibcVersionRuntime?: string}}
      | undefined;
    const header = report?.header;
    const libc = header?.glibcVersionRuntime ? "gnu" : "musl";
    return `compositor-linux-${process.arch}-${libc}`;
  }
  throw new Error(`Remotion binaries are not available for ${process.platform}-${process.arch}.`);
};

const findFile = (directory: string, wantedBasename: string): string | null => {
  if (!existsSync(directory)) return null;
  const queue = [directory];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const entry of readdirSync(current, {withFileTypes: true})) {
      const path = join(current, entry.name);
      if (entry.isFile() && basename(path).toLowerCase() === wantedBasename.toLowerCase()) {
        return path;
      }
      if (entry.isDirectory()) queue.push(path);
    }
  }
  return null;
};

/** Resolve only Remotion's platform binaries; never fall back to the host PATH. */
export const resolveRemotionBinaries = (rootDir = process.cwd()): RemotionBinaries => {
  const packageRoot = resolve(rootDir, "node_modules", "@remotion");
  if (!existsSync(packageRoot)) {
    throw new Error(`Remotion packages were not found at ${packageRoot}. Install dependencies first.`);
  }

  const packageName = compositorPackageName();
  const candidates = [join(packageRoot, packageName)];

  for (const directory of candidates) {
    const ffmpeg = findFile(directory, executableName("ffmpeg"));
    const ffprobe = findFile(directory, executableName("ffprobe"));
    if (ffmpeg && ffprobe) return {directory, ffmpeg, ffprobe};
  }

  throw new Error(
    `Bundled ffmpeg/ffprobe were not found below ${packageRoot}. ` +
      "The @remotion/compositor package must match this platform.",
  );
};
