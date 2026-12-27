/**
 * 045 T041 — the HOST-side compatibility-RECOGNITION bridge into the live boot path.
 *
 * The CLI is the HOST: when the operator opts into a compatibility plugin (ever.yml `extensions:`
 * names it), the host asks that plugin to RECOGNIZE the repo AS-IS — a `recognize(root)` surface that
 * returns which external-standard concepts are present + where — and folds the recognized concept
 * LOCATIONS into the real boot consumers (FR-004). This is the missing edge the completeness audit
 * flagged: a compatibility plugin's recognizer existed + was tested, but NO running consumer ingested
 * its report, so a recognized identity/instruction file never reached a live boot.
 *
 * This edge is GENERIC + OPT-IN, mirroring `manifest-bridge.ts`: it activates ONLY when the operator
 * selects a plugin in `extensions:`, resolves each selection token to a real package via the
 * `@ever-zero/catalog` DATA table, dynamically imports it (install-at-runtime — Principle 9), and calls the
 * plugin's OPTIONAL `recognize(root)` surface when present. It NAMES no concrete plugin and no external
 * standard as a literal (the standard's name lives ONLY in the plugin package + the catalog DATA table
 * — the integration-naming rule). Every failure mode (not selected, token maps to no package, not
 * installed, no recognize surface, a repo the plugin does not recognize) is an honest NO-OP that
 * returns an EMPTY recognition — boot is never blocked and a native project is byte-identical
 * (strictly additive). Read-only: recognition NEVER moves/rewrites a file.
 *
 * Creds-free + offline-deterministic: the package loader is injectable so tests drive a SCRIPTED FAKE
 * (no real dynamic import, no disk, no network).
 *
 * ever-zero-cli · apps/cli/src/config/compat-recognition-bridge.ts
 */

import { resolveCatalogPackage } from "@ever-zero/catalog";

/** One recognized concept location, mirrored STRUCTURALLY so no plugin type crosses the host seam. */
export interface RecognizedConcept {
  /** The 036 concept (e.g. `instructions`, `memory`, `skills`, `agents`) or an extension concept. */
  readonly concept: string;
  /** The as-is path(s) bound for this concept (>=1; >1 = a dual/union recognition). */
  readonly paths: readonly string[];
  /** The recognizer's strategy token (e.g. `assemble`, `map`) — carried for observability. */
  readonly strategy: string;
}

/** The host-generic compatibility recognition surfaced onto the boot context (045; observable, NFR-007). */
export interface CompatRecognition {
  /** Whether an OPT-IN compatibility plugin was selected AND recognized the repo. */
  readonly recognized: boolean;
  /** The recognized concept locations (empty when nothing was recognized). */
  readonly concepts: readonly RecognizedConcept[];
}

/** An empty (no-op) recognition — the additive default a native / unrecognized boot yields. */
export const EMPTY_COMPAT_RECOGNITION: CompatRecognition = Object.freeze({
  recognized: false,
  concepts: Object.freeze([]),
});

/** The minimal duck-typed recognition surface a compatibility plugin MAY export (generic, no plugin named). */
interface RecognitionModule {
  recognize?(root: string): Promise<{
    recognized?: readonly { concept?: unknown; paths?: unknown; strategy?: unknown }[];
  }>;
}

/** Loads a package by its resolved name (dynamic import by default; injectable for tests). */
export type RecognitionPackageLoader = (pkg: string) => Promise<RecognitionModule | undefined>;

/** Inputs to {@link recognizeCompat}: the repo root, the opt-in extension tokens, an optional loader. */
export interface RecognizeCompatOptions {
  /** The repo root the recognition reads from (the host's cwd). */
  readonly root: string;
  /** The ever.yml `extensions:` opt-in tokens (the host's selection surface). */
  readonly extensions: readonly string[];
  /** The package loader (default: a runtime dynamic import of the catalog-resolved package). */
  readonly load?: RecognitionPackageLoader;
}

/** The default loader: dynamically import the resolved package at RUNTIME (install-at-runtime, P9). */
const defaultLoader: RecognitionPackageLoader = async (pkg: string) => {
  const mod = (await import(/* @vite-ignore */ pkg)) as RecognitionModule;
  return mod;
};

/** Normalize a raw recognition report's `recognized` list into the host-generic concept shape. */
function normalizeConcepts(report: {
  recognized?: readonly { concept?: unknown; paths?: unknown; strategy?: unknown }[];
}): RecognizedConcept[] {
  const concepts: RecognizedConcept[] = [];
  for (const status of report.recognized ?? []) {
    const concept = typeof status.concept === "string" ? status.concept : undefined;
    const paths = Array.isArray(status.paths)
      ? status.paths.filter((p): p is string => typeof p === "string")
      : [];
    if (concept === undefined || paths.length === 0) continue;
    const strategy = typeof status.strategy === "string" ? status.strategy : "";
    concepts.push({ concept, paths, strategy });
  }
  return concepts;
}

/**
 * Recognize a repo through a selected OPT-IN compatibility plugin on boot (FR-004). Scans the ever.yml
 * `extensions:` tokens, resolves each to a real package via the catalog, dynamically imports it, and —
 * when it exposes a `recognize(root)` surface — calls it and returns the recognized concept locations
 * mirrored into the host-generic {@link CompatRecognition} shape (no plugin type crosses the seam). The
 * FIRST plugin that recognizes the repo wins (typically only one compatibility plugin is selected).
 * Every other path — nothing selected, a token maps to no package, not installed, no recognize surface,
 * a repo none recognizes — yields {@link EMPTY_COMPAT_RECOGNITION} (an honest no-op; boot is never
 * blocked). Read-only; the input is never mutated (a reviewable data read, Principle 1).
 */
export async function recognizeCompat(
  opts: RecognizeCompatOptions,
): Promise<CompatRecognition> {
  const load = opts.load ?? defaultLoader;

  for (const token of opts.extensions) {
    const pkg = resolveCatalogPackage(token);
    if (pkg === undefined) continue; // not a catalogued package — nothing to recognize.

    let mod: RecognitionModule | undefined;
    try {
      mod = await load(pkg);
    } catch {
      continue; // not installed / failed to load — honest no-op, never throws.
    }
    if (!mod || typeof mod.recognize !== "function") continue; // a non-recognition plugin — skip.

    let report: Awaited<ReturnType<NonNullable<RecognitionModule["recognize"]>>>;
    try {
      report = await mod.recognize(opts.root);
    } catch {
      continue; // a recognition failure is an honest no-op, never blocks boot.
    }

    const concepts = normalizeConcepts(report);
    if (concepts.length === 0) continue; // this plugin recognized nothing here — try the next token.
    return { recognized: true, concepts: Object.freeze(concepts) };
  }

  return EMPTY_COMPAT_RECOGNITION;
}

/**
 * The recognized `instructions` concept's as-is paths (identity file → …), or `[]` if none (045). The
 * host folds these into the served instruction preamble so a recognized identity file reaches the live
 * instruction consumer.
 */
export function compatInstructionPaths(recognition: CompatRecognition): readonly string[] {
  const instr = recognition.concepts.find((c) => c.concept === "instructions");
  return instr ? instr.paths : [];
}
