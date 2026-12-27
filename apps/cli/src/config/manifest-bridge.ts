/**
 * 045 T039 — the HOST-side agent-manifest bridge into the kernel `DeclarativeSelection`.
 *
 * The CLI is the HOST: it (never the kernel — FR-015, Principle 1) reads a repo's external agent
 * manifest and folds its declarative selection fragment into the `DeclarativeSelection` it hands the
 * kernel at boot. This is a thin, GENERIC, OPT-IN edge: it activates ONLY when the operator selects a
 * compatibility plugin in ever.yml `extensions:`, and it resolves that selection token to a real
 * package via the `@ever-zero/catalog` table (DATA) — so the external standard's name lives ONLY in the
 * catalog table + the plugin package, never as a literal in this CLI source (integration-naming rule;
 * FR-016/FR-018).
 *
 * A selected compatibility plugin MAY export a bridge surface — `readManifest(root)` (read the repo's
 * manifest as FACTS, or `undefined` when absent) and `bridgeSelection(manifest)` (project it into a
 * selection fragment carrying model/runtime advisory facts + secret env-var NAMES). The host loads the
 * package, calls the surface when present, and merges the fragment BY NAME — never a secret value
 * (Principle 9), and never overwriting a name the host already declared (the host config wins; the
 * merge is strictly additive). Every failure mode (no plugin selected, token maps to no package, the
 * package is not installed / lacks a bridge / has no manifest) is an honest NO-OP that returns the
 * selection unchanged — recognizing a repo never throws and never boots a degraded kernel.
 *
 * Creds-free + offline-deterministic: the package loader is injectable so tests drive a SCRIPTED FAKE
 * (no real dynamic import, no disk, no network). The default loader dynamically imports the
 * catalog-resolved package at runtime (install-at-runtime, never build-wired — Principle 9).
 *
 * ever-zero-cli · apps/cli/src/config/manifest-bridge.ts
 */

import { resolveCatalogPackage } from "@ever-zero/catalog";
import type { DeclarativeSelection } from "@ever-zero/kernel";

/**
 * The OPTIONAL bridge surface a compatibility plugin may export. Structural (duck-typed) so the host
 * stays generic — it names no concrete plugin. `readManifest` returns the parsed manifest FACTS (or
 * `undefined` when the repo has none); `bridgeSelection` projects those facts into the host selection
 * fragment (secret env-var NAMES only — never values).
 */
export interface ManifestBridgeModule {
  readManifest?(root: string): Promise<unknown> | unknown;
  bridgeSelection?(manifest: unknown): ManifestSelectionFragment;
}

/** The selection fragment a bridge produces: advisory model/runtime facts + secret NAMES (P9). */
export interface ManifestSelectionFragment {
  readonly model?: unknown;
  readonly runtime?: unknown;
  /** Secret env-var NAMES only (Principle 9). Never a secret value. */
  readonly secrets?: Readonly<Record<string, string>>;
}

/** Loads a package by its resolved name, or `undefined`/throw when it is not installed. Injectable. */
export type ManifestPackageLoader = (pkg: string) => Promise<ManifestBridgeModule | undefined>;

/** Inputs to {@link applyManifestBridge}: the repo root, the base selection, and an optional loader. */
export interface ApplyManifestBridgeOptions {
  /** The repo root the manifest is read from (the host's cwd). */
  readonly root: string;
  /** The base `DeclarativeSelection` already projected from ever.yml (037 + 036). */
  readonly selection: DeclarativeSelection;
  /** The package loader (default: a runtime dynamic import of the catalog-resolved package). */
  readonly load?: ManifestPackageLoader;
}

/**
 * The default loader: dynamically import the resolved package at RUNTIME (install-at-runtime, never
 * build-wired — Principle 9). The package name is a runtime string resolved from the catalog +
 * ever.yml selection — no concrete plugin is statically imported here, so no external standard is
 * named in this source. A not-installed package (the import rejects) is caught by the caller and
 * treated as an honest no-op.
 */
const defaultLoader: ManifestPackageLoader = async (pkg: string) => {
  const mod = (await import(/* @vite-ignore */ pkg)) as ManifestBridgeModule;
  return mod;
};

/**
 * Fold a selected compatibility plugin's recognized agent-manifest fragment into the kernel
 * `DeclarativeSelection` (T039). OPT-IN: scans the ever.yml `extensions:` tokens, resolves each to a
 * real package via the catalog, loads the package, and (when it exposes the bridge surface and the
 * repo actually has a manifest) merges its selection fragment BY NAME. Strictly additive + honest:
 *
 *   - no compatibility plugin selected / token maps to no catalog package ⇒ the selection is returned
 *     UNCHANGED (a project that opts into nothing boots exactly as before);
 *   - a package that is not installed / lacks a bridge / has no manifest ⇒ an honest NO-OP (no throw);
 *   - secrets merge BY NAME only (Principle 9) and never overwrite a name the host already declared
 *     (the ever.yml selection wins — the merge only ADDS names the manifest contributes).
 *
 * The kernel still never opens the manifest (FR-015). Returns a NEW selection object; the input is
 * never mutated (a reviewable data read — Principle 1).
 */
export async function applyManifestBridge(
  opts: ApplyManifestBridgeOptions,
): Promise<DeclarativeSelection> {
  const load = opts.load ?? defaultLoader;
  const extensions = opts.selection.extensions ?? [];

  // The accumulated by-NAME secret additions a recognized manifest contributes (never values).
  const addedSecrets: Record<string, string> = {};

  for (const token of extensions) {
    const pkg = resolveCatalogPackage(token);
    if (pkg === undefined) continue; // not a catalogued package — nothing to bridge.

    let mod: ManifestBridgeModule | undefined;
    try {
      mod = await load(pkg);
    } catch {
      continue; // not installed / failed to load — honest no-op, never throws.
    }
    if (!mod || typeof mod.readManifest !== "function" || typeof mod.bridgeSelection !== "function") {
      continue; // a non-bridge plugin — nothing to recognize here.
    }

    let manifest: unknown;
    try {
      manifest = await mod.readManifest(opts.root);
    } catch {
      continue; // a read failure is reported elsewhere; here it is an honest no-op.
    }
    if (manifest === undefined || manifest === null) continue; // no manifest in this repo.

    let fragment: ManifestSelectionFragment;
    try {
      fragment = mod.bridgeSelection(manifest);
    } catch {
      continue;
    }
    if (fragment.secrets) {
      for (const [name, ref] of Object.entries(fragment.secrets)) {
        if (typeof ref === "string" && !(name in addedSecrets)) addedSecrets[name] = ref;
      }
    }
  }

  if (Object.keys(addedSecrets).length === 0) {
    return opts.selection; // nothing recognized — return the base selection unchanged.
  }

  // Merge BY NAME: the host-declared secrets WIN; the manifest only ADDS names the host did not name.
  const merged: Record<string, string> = { ...addedSecrets, ...(opts.selection.secrets ?? {}) };
  return { ...opts.selection, secrets: merged };
}
