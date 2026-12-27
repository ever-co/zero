#!/usr/bin/env node
/**
 * CI publish guard. Every PUBLISHABLE scoped `@ever-zero/*` package MUST be private
 * (`publishConfig.access === "restricted"`), so an accidental `--access public` or a
 * missing config can never publish a package with the wrong access level.
 *
 * - Packages marked `"private": true` (e.g. apps/e2e) are skipped — they never publish.
 * - UNSCOPED packages (e.g. `create-ever-zero`) are allowed to be public (npm cannot make
 *   unscoped packages private), so they are not checked here.
 *
 * Second check: a published package must not depend at runtime (`dependencies`, or a peer not
 * marked optional) through `workspace:` on a workspace package that never publishes (`"private"`,
 * or no name/version, exactly as `lib/publish-plan.mjs` skips it). Such a package publishes fine
 * but cannot be installed from npm: `@ever-zero/cli` 0.1.19 shipped depending on the never-published
 * `@ever-zero/compliance-sec`, and every `npm install` 404'd. `optionalDependencies` and optional peers
 * are left alone: npm installs without them.
 *
 * Exits non-zero (failing the release) on either kind of offender.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const roots = ["packages", "packages/plugins", "apps"];
// Every pnpm-workspace.yaml glob: a `workspace:` dependency can point into any of them.
const workspaceRoots = [...roots, "examples"];

/** Every workspace package.json that parses, with where it lives. */
const workspace = [];
for (const root of workspaceRoots) {
  const abs = join(repoRoot, root);
  if (!existsSync(abs)) continue;
  for (const name of readdirSync(abs)) {
    const pj = join(abs, name, "package.json");
    if (!existsSync(pj)) continue;
    try {
      workspace.push({ dir: `${root}/${name}`, p: JSON.parse(readFileSync(pj, "utf8")) });
    } catch {
      continue;
    }
  }
}
const neverPublished = new Set(
  workspace.filter(({ p }) => p.name && (p.private || !p.version)).map(({ p }) => p.name),
);
const published = workspace.filter(({ dir, p }) => roots.some((r) => dir.startsWith(`${r}/`)) && !p.private);

/** Runtime `workspace:` dependencies npm must resolve: `dependencies` plus non-optional peers. */
function requiredWorkspaceDeps(p) {
  const out = [];
  for (const [dep, range] of Object.entries(p.dependencies ?? {})) out.push(["dependencies", dep, range]);
  for (const [dep, range] of Object.entries(p.peerDependencies ?? {})) {
    if (!p.peerDependenciesMeta?.[dep]?.optional) out.push(["peerDependencies", dep, range]);
  }
  return out.filter(([, , range]) => String(range).startsWith("workspace:"));
}

const offenders = [];
const unreachable = [];
let checked = 0;

for (const { dir, p } of published) {
  for (const [field, dep] of requiredWorkspaceDeps(p)) {
    if (neverPublished.has(dep)) unreachable.push(`${p.name} (${dir}) ${field} → ${dep}, which never publishes`);
  }
  if (!String(p.name ?? "").startsWith("@ever-zero/")) continue; // unscoped may be public
  checked++;
  const access = p.publishConfig?.access;
  if (access !== "restricted") {
    offenders.push(`${p.name} (publishConfig.access=${access ?? "undefined"})`);
  }
}

if (offenders.length > 0) {
  console.error("✖ These scoped @ever-zero/* packages are NOT private (publishConfig.access must be \"restricted\"):");
  for (const o of offenders) console.error("   - " + o);
  console.error("\nRefusing to publish. Set publishConfig.access=\"restricted\" (or mark the package private) before release.");
}
if (unreachable.length > 0) {
  console.error("✖ These published packages depend at runtime on a package that never publishes, so npm cannot install them:");
  for (const u of unreachable) console.error("   - " + u);
  console.error("\nRefusing to publish. Make the dependency publishable (drop \"private\", keep access restricted), or move it to devDependencies / an optional peer.");
}
if (offenders.length > 0 || unreachable.length > 0) process.exit(1);

console.log(`✓ all ${checked} scoped @ever-zero/* packages are private (publishConfig.access=restricted)`);
console.log("✓ no published package depends at runtime on a private workspace package");
