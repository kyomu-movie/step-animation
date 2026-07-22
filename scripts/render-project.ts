import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {renderProject} from "../src/media/render";

export type RenderCliOptions = {
  projectId: string;
  rootDir: string;
  concurrency?: number | `${number}%`;
};

const valueAfter = (args: string[], index: number, flag: string): string => {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value.`);
  return value;
};

export const parseRenderArgs = (args: string[], cwd = process.cwd()): RenderCliOptions => {
  let projectId: string | undefined;
  let rootDir = cwd;
  let concurrency: number | `${number}%` | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--project") {
      projectId = valueAfter(args, index, arg);
      index += 1;
    } else if (arg.startsWith("--project=")) {
      projectId = arg.slice("--project=".length);
    } else if (arg === "--root") {
      rootDir = valueAfter(args, index, arg);
      index += 1;
    } else if (arg.startsWith("--root=")) {
      rootDir = arg.slice("--root=".length);
    } else if (arg === "--concurrency") {
      const value = valueAfter(args, index, arg);
      concurrency = value.endsWith("%") ? (value as `${number}%`) : Number(value);
      index += 1;
    } else if (!arg.startsWith("--") && !projectId) {
      projectId = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!projectId) throw new Error("Usage: npm run codex:render -- --project <id>");
  if (typeof concurrency === "number" && (!Number.isInteger(concurrency) || concurrency < 1)) {
    throw new Error("--concurrency must be a positive integer or percentage.");
  }
  if (typeof concurrency === "string" && !/^(?:100|[1-9][0-9]?)%$/u.test(concurrency)) {
    throw new Error("--concurrency percentage must be between 0% and 100%.");
  }
  return {projectId, rootDir: resolve(rootDir), ...(concurrency ? {concurrency} : {})};
};

export const main = async (args = process.argv.slice(2)): Promise<void> => {
  const result = await renderProject(parseRenderArgs(args));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
};

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
