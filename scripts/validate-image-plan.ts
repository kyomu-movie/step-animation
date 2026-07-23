import path from "node:path";
import { parseCliArgs, requiredOption, stringOption } from "../src/core/cli.js";
import { validateImagePlanDocument } from "../src/core/image-plan.js";
import { readJsonFile } from "../src/core/json.js";
import { resolveProjectPaths } from "../src/core/paths.js";

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const workspaceRoot = path.resolve(stringOption(args, "root") ?? process.cwd());
  const paths = await resolveProjectPaths(workspaceRoot, requiredOption(args, "project"));
  const report = await validateImagePlanDocument(await readJsonFile(paths.imagePlan));
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
