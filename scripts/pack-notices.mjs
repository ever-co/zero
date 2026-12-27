/**
 * Stage attribution alongside the compiled files that pnpm packs. The workspace
 * licence is included automatically, but NOTICE refers to CREDITS.md and both
 * need to travel with the package. Keep their contents identical to the root.
 */
import { copyFileSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(process.cwd(), "dist");
if (!lstatSync(dist, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error("Build this package before packing it (expected a dist directory).");
}

for (const name of ["NOTICE", "CREDITS.md"]) {
  const source = join(root, name);
  const target = join(dist, name);
  const prior = lstatSync(target, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isFile() || prior.nlink !== 1) {
      throw new Error(`Expected a regular, unlinked file at ${target}`);
    }
    if (readFileSync(source).equals(readFileSync(target))) continue;
  }
  copyFileSync(source, target);
}
