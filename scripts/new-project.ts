import path from "node:path";
import { parseCliArgs, stringOption } from "../src/core/cli.js";
import { createNewProject } from "../src/core/project.js";

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const workspaceRoot = path.resolve(stringOption(args, "root") ?? process.cwd());
  const source = stringOption(args, "source");
  const result = await createNewProject({
    workspaceRoot,
    ...(source ? { sourceImage: path.resolve(source) } : {}),
  });
  console.log(
    JSON.stringify({
      ok: true,
      id: result.id,
      project: result.paths.projectRoot,
      private: result.paths.privateDir,
      state: result.paths.projectState,
    }),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
