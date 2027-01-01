/**
 * Spec 034 FR-004/005. Pin the runnable part of ever.output/ at build time.
 * Copy only server and public when starting a local deployment. Later builds
 * replace those folders, while the running server must keep its own files.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { resolveRef } from "isomorphic-git";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Environment, ImmutableRender } from "./contracts.js";

export const BUILD_INTENT = "local-bundle-v1";

/** Hash the same bytes we stage. No paths or entry points come from the render index. */
async function bundleDigest(root: string, destination?: string): Promise<string> {
  const digest = createHash("sha256");
  let hasEntry = false;
  async function visit(name: string): Promise<void> {
    const file = join(root, name);
    const stat = await lstat(file);
    if (stat.isDirectory()) {
      if (destination) await mkdir(join(destination, name));
      for (const child of (await readdir(file)).sort()) await visit(name + "/" + child);
      return;
    }
    if (!stat.isFile()) throw new Error(`Expected a regular build file: ${name}`);
    const bytes = await readFile(file);
    if (name === "server/index.mjs" && bytes.length > 0) hasEntry = true;
    digest.update(JSON.stringify([name, bytes.length]));
    digest.update(bytes);
    if (destination) await writeFile(join(destination, name), bytes, { flag: "wx" });
  }
  await visit("server");
  await visit("public");
  if (!hasEntry) throw new Error("Missing built server. Run `0 build` first.");
  return digest.digest("hex");
}

export async function localRender(cwd: string, env: Environment): Promise<ImmutableRender> {
  const dataVersion = await bundleDigest(join(cwd, "ever.output"));
  // A scaffold need not have a commit yet. The bundle hash also covers uncommitted edits.
  const revision = await resolveRef({ fs, dir: cwd, ref: "HEAD" }).catch(() => "unversioned");
  return {
    id: `build-${env}-${dataVersion}`,
    env,
    commit: revision,
    output: "ever.output/",
    pinnedBy: { intent: BUILD_INTENT, dataVersion, seed: 0 },
  };
}

/** A target must never start a replacement bundle under an existing render ID. */
export async function stageLocalRender(cwd: string, render: ImmutableRender): Promise<string> {
  const parent = join(cwd, ".ever-deploy");
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent, "build-"));
  try {
    const digest = await bundleDigest(join(cwd, "ever.output"), dir);
    if (render.pinnedBy.dataVersion !== digest || render.id !== `build-${render.env}-${digest}`) {
      throw new Error("The built files changed. Run `0 build` again before deploying.");
    }
    return join(dir, "server", "index.mjs");
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
