#!/usr/bin/env node
/**
 * Writes (or, with `--remove`, deletes) `oclif.manifest.json` for the `0` binary, as `prepack` /
 * `postpack` around `pnpm publish`.
 *
 * Without a manifest, oclif `import()`s EVERY module under `dist/commands` on each start just to
 * index the verbs, which pulls in the kernel and runtime graph for a plain `0 --version`. Measured
 * on the packed 0.1.20 installed from npm: `0 --version` went from 6-7 s to
 * 1.7-2.8 s, and `0 init` from 7-11 s to 5 s.
 *
 * The manifest exists only inside the published tarball: `postpack` removes it again, and `build`
 * removes any leftover first (a pack that dies between prepack and postpack would otherwise leave a
 * git-ignored manifest that oclif trusts), so a development build never routes through a stale verb
 * list and new commands keep appearing at once.
 * It is what `oclif manifest` writes, without adding the `oclif` dev CLI: load this package as an
 * oclif plugin with its manifest ignored, then serialize `plugin.manifest`. Run it under tsx
 * (`node --import tsx`): inside the monorepo, workspace packages export their `.ts` sources (only
 * the published tarball points them at `dist`), so loading the commands needs the loader.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "oclif.manifest.json");

if (process.argv.includes("--remove")) {
  rmSync(target, { force: true });
} else {
  if (!existsSync(join(root, "dist", "commands"))) {
    console.error("✖ dist/commands is missing: build the CLI before packing it.");
    process.exit(1);
  }
  // Imported here, not at the top: `--remove` runs before every `build` and must not load oclif.
  const { Plugin } = await import("@oclif/core");
  const plugin = new Plugin({ root, type: "core", ignoreManifest: true, errorOnManifestCreate: true });
  await plugin.load();
  const commands = Object.keys(plugin.manifest.commands ?? {});
  if (commands.length === 0) {
    console.error("✖ oclif found no commands under dist/commands; refusing to ship an empty manifest.");
    process.exit(1);
  }
  writeFileSync(target, JSON.stringify(plugin.manifest, null, 2) + "\n");
  console.log(`✓ oclif.manifest.json: ${commands.length} commands, version ${plugin.manifest.version}`);
}
