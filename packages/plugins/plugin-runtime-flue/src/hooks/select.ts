/**
 * @ever-zero/plugin-runtime-flue · hooks/select.ts — the opt-in token match + fail-closed `select`.
 *
 * Role (044, FR-019/FR-021/FR-022/NFR-002): `matchesFlueToken` canonicalizes the host-parsed
 *   `runtime:` / `providers.agent` value to decide whether the Flue runtime is selected (opt-in; the
 *   native runtime is the OSS default). `FLUE_NEEDS` is the least-privilege manifest (network deny-all,
 *   secrets BY NAME, fs rw the gitignored build cache + ro the data repo). `flueSelect` asserts the
 *   `@flue/runtime` dep + the Node floor and FAILS CLOSED with an actionable message when either is
 *   unmet — NEVER silently falling back to native (CL-3). A blank credential is treated as ABSENT.
 *
 * Implemented (T027). Pure + deterministic; consumes only @ever-zero/core seam shapes (no @flue/* import).
 */

import { FLUE_TOKENS } from "../contracts.js";
import type { RuntimeNeeds } from "@ever-zero/core";

/** The Flue packages that MUST be installed for the selected boot path (the published surface). */
export const FLUE_REQUIRED_PACKAGES = ["@flue/runtime", "@flue/runtime/node"] as const;

/** The minimum Node version Flue + the in-process leg require (the engines floor). */
export const FLUE_NODE_FLOOR = "22.19.0" as const;

/**
 * The least-privilege capability manifest the plugin declares; the kernel grants ONLY these (P9,
 * FR-005/FR-022). Allow-list, not deny-list: `network: []` (deny-all egress at selection; the model
 * host is granted by name when the model leg runs), `secrets` BY NAME (`ANTHROPIC_API_KEY`), fs rw the
 * gitignored build cache + ro the data repo / ever.yml. Mirrors package.json `ever.needs`.
 */
export const FLUE_NEEDS: RuntimeNeeds = {
  network: [],
  secrets: ["ANTHROPIC_API_KEY"],
  filesystem: [
    { path: "ever.output/flue/**", mode: "rw" },
    { path: ".ever/**", mode: "ro" },
    { path: "ever.yml", mode: "ro" },
  ],
};

/** Canonicalize a host-parsed token value (lower-cased, trimmed). */
function canon(token: unknown): string | undefined {
  if (typeof token !== "string") return undefined;
  const t = token.trim().toLowerCase();
  return t.length === 0 ? undefined : t;
}

/**
 * True when `token` canonicalizes to one of the Flue runtime tokens (opt-in selection). Robust to
 * surrounding whitespace + case; never matches a non-Flue token (the native runtime / any other
 * runtime returns false, so the plugin contributes nothing unless explicitly selected).
 */
export function matchesFlueToken(token: unknown): boolean {
  const c = canon(token);
  if (c === undefined) return false;
  return (FLUE_TOKENS as readonly string[]).some((t) => t.toLowerCase() === c);
}

/** The context `flueSelect` inspects: the selected token, package presence, Node version, secrets-by-name. */
export interface FlueSelectContext {
  /** The host-parsed selection token (already matched to Flue by `apply`). */
  readonly token: string;
  /** True when a required package is resolvable in the environment. */
  readonly hasPackage: (name: string) => boolean;
  /** The running Node version (e.g. `process.versions.node`). */
  readonly nodeVersion: string;
  /** Resolve a secret by NAME; a blank value resolves to `undefined` (treated as ABSENT; NFR-002). */
  readonly secret: (name: string) => string | undefined;
}

/** Parse a dotted version into a numeric tuple (missing parts default to 0). */
function parseVersion(v: string): [number, number, number] {
  const parts = v.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10));
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

/** True when `actual` >= `floor` (semver-ish, major.minor.patch). */
function meetsFloor(actual: string, floor: string): boolean {
  const a = parseVersion(actual);
  const f = parseVersion(floor);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) > (f[i] ?? 0)) return true;
    if ((a[i] ?? 0) < (f[i] ?? 0)) return false;
  }
  return true; // equal
}

/**
 * The `select` hook: confirm the `@flue/runtime` dep is installed and Node meets the floor, FAILING
 * CLOSED with an actionable message otherwise — selecting an opt-in runtime must NEVER silently
 * degrade to a foreign/native fallback (CL-3). Creds are NOT required at selection (they are checked at
 * the model/deploy leg, by name); a blank credential is never passed through as an empty token.
 */
export function flueSelect(ctx: FlueSelectContext): void {
  const missing = FLUE_REQUIRED_PACKAGES.filter((pkg) => !ctx.hasPackage(pkg));
  if (missing.length > 0) {
    throw new Error(
      `@ever-zero/plugin-runtime-flue: the Flue runtime was selected but its required package(s) are not ` +
        `installed: ${missing.join(", ")}. Install them (e.g. \`pnpm add @flue/runtime\`) or remove ` +
        "the Flue selection from ever.yml. Selecting Flue never silently falls back to native (CL-3).",
    );
  }
  if (!meetsFloor(ctx.nodeVersion, FLUE_NODE_FLOOR)) {
    throw new Error(
      `@ever-zero/plugin-runtime-flue: the Flue runtime requires Node >= ${FLUE_NODE_FLOOR}, but the ` +
        `running version is ${ctx.nodeVersion}. Upgrade Node or remove the Flue selection. ` +
        "Selecting Flue never silently falls back to native (CL-3).",
    );
  }
  // Secrets are by NAME; a blank value is ABSENT (never an empty token). Not required at selection.
  void ctx.secret;
}
