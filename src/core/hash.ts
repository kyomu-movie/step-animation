import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type HashEntry =
  | { name: string; file: string }
  | { name: string; value: unknown }
  | { name: string; bytes: Uint8Array };

export function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, sortJson(child)]),
    );
  }
  return value;
}

export async function hashEntries(entries: HashEntry[]): Promise<string> {
  const hash = createHash("sha256");
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of sorted) {
    hash.update(entry.name);
    hash.update("\0");
    if ("file" in entry) {
      hash.update(await readFile(entry.file));
    } else if ("bytes" in entry) {
      hash.update(entry.bytes);
    } else {
      hash.update(stableStringify(entry.value));
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

export async function hashFiles(files: string[], relativeTo?: string): Promise<string> {
  return hashEntries(
    files.map((file) => ({
      name: relativeTo ? path.relative(relativeTo, file).replaceAll(path.sep, "/") : path.basename(file),
      file,
    })),
  );
}

export const isSha256 = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

