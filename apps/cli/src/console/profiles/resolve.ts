/**
 * console/profiles/resolve — named `--profile <name>` declarative overlays (T040, FR-021).
 *
 * A profile is a named DECLARATIVE overlay over `ever.yml` (never `ever.config.ts` — Principle 1).
 * Project scope (`.ever/profiles/<name>.yml`) overrides/extends user scope (`~/.ever/profiles/
 * <name>.yml`). Secrets in an overlay stay BY NAME, resolved via the secrets provider, never inlined
 * (NFR-006, §33, Principle 9).
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import { deepMerge } from "@ever-zero/kernel";
import type { Profile } from "../contracts-v2.js";
import type { EverYml } from "../../ever-yml.js";

/**
 * Heuristic guard: an overlay value that looks like a literal secret is rejected (Principle 9). A
 * long (>40 char), space-free run of token characters is treated as a leaked secret; a `@name`
 * reference (the secrets-by-name form) contains the `@`/short shape and passes.
 */
export function looksLikeSecretValue(value: string): boolean {
  return value.length > 40 && /[A-Za-z0-9+/_=-]{40,}/.test(value) && !value.includes(" ");
}

/**
 * Walk an overlay and throw if any string value looks like an inlined secret (NFR-006). Exposed so
 * a caller can validate an overlay independently of {@link loadProfile}.
 */
export function assertSecretsByName(overlay: unknown, at = "overlay"): void {
  if (typeof overlay === "string") {
    if (looksLikeSecretValue(overlay)) {
      throw new Error(
        `Profile ${at} appears to inline a secret value — overlays reference secrets BY NAME only ` +
          `(NFR-006, Principle 9).`,
      );
    }
    return;
  }
  if (Array.isArray(overlay)) {
    overlay.forEach((v, i) => assertSecretsByName(v, `${at}[${i}]`));
    return;
  }
  if (overlay && typeof overlay === "object") {
    for (const [k, v] of Object.entries(overlay)) assertSecretsByName(v, `${at}.${k}`);
  }
}

/** Read a profile overlay file from a scope dir, or null if absent. */
async function readProfileFile(dir: string, name: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(path.join(dir, "profiles", `${name}.yml`), "utf8");
    const parsed = parseYaml(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

/**
 * Load a named profile, preferring project (`.ever/`) scope over user (`~/.ever/`) scope. Returns
 * `null` when neither scope defines the profile. Asserts secrets-by-name before returning (NFR-006).
 */
export async function loadProfile(repoRoot: string, name: string): Promise<Profile | null> {
  const projectDir = path.join(repoRoot, ".ever");
  const userDir = path.join(os.homedir(), ".ever");

  const project = await readProfileFile(projectDir, name);
  if (project !== null) {
    assertSecretsByName(project, `profile "${name}"`);
    return { name, scope: "project", overlay: project };
  }
  const user = await readProfileFile(userDir, name);
  if (user !== null) {
    assertSecretsByName(user, `profile "${name}"`);
    return { name, scope: "user", overlay: user };
  }
  return null;
}

/**
 * Apply a profile overlay on top of a base `ever.yml` (declarative deep-merge — the same waterfall
 * the kernel uses for config). Project scope overrides/extends user scope by virtue of `loadProfile`
 * preferring project. The result is a new `EverYml` — the overlay is never written back as code.
 */
export function applyProfile(base: EverYml, profile: Profile): EverYml {
  return deepMerge(base as Record<string, unknown>, profile.overlay) as EverYml;
}

/** Convenience: load + apply a named profile over the base config, or return the base unchanged. */
export async function resolveWithProfile(
  repoRoot: string,
  base: EverYml,
  name: string | undefined,
): Promise<{ config: EverYml; profile: Profile | null }> {
  if (name === undefined) return { config: base, profile: null };
  const profile = await loadProfile(repoRoot, name);
  if (profile === null) return { config: base, profile: null };
  return { config: applyProfile(base, profile), profile };
}
