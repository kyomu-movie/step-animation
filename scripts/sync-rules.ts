import path from "node:path";

import { parseCliArgs, stringOption } from "../src/core/cli.js";
import { syncApprovedRules } from "../src/core/rules.js";

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const cacheRoot = stringOption(args, "cache-root");
  const remoteUrl = stringOption(args, "remote-url");
  const pluginVersion = stringOption(args, "plugin-version");
  const result = await syncApprovedRules({
    ...(cacheRoot ? { cacheRoot: path.resolve(cacheRoot) } : {}),
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(pluginVersion ? { installedPluginVersion: pluginVersion } : {}),
  });
  console.log(JSON.stringify({ ok: true, ...result }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});