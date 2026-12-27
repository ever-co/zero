/**
 * `0 why <url|artifact>` — explain a render's OR a materialized artifact's provenance, READ-ONLY by
 * construction (FR-015, FR-022, NFR-006; §15.2, §70.5 line 4776).
 *
 * `why` is NOT a teaching verb: it appends nothing, writes nothing, and opens no write path. It
 * surfaces:
 *   - for a render URL/route — WHICH facts/skills/data-source produced a render (the render trace);
 *   - for a materialized artifact path (037) — the artifact's `Provenance`: target, strategy (det/ai),
 *     sourceFacts, seed, dataVersion, model, the per-layer gate verdict, and status, read in the fixed
 *     order (committed header → `.ever/state.json` → cache sidecar).
 *
 * The artifact branch is ADDITIVE: the existing render-trace path is unchanged; an arg that looks like
 * a code artifact path routes to the materialize-provenance reader, everything else keeps the
 * render-trace behavior. The base `EverCommand.requiresBoot` stays true so the read can reach the
 * runtime's trace, but the command never resolves the GitProvider/secrets write sockets.
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { explainUrl } from "../provenance.js";
import { explainArtifact } from "../materialize-provenance.js";

/** Code-artifact file extensions a `0 why <artifact>` arg may carry (materialize-provenance branch). */
const ARTIFACT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"] as const;

/**
 * Whether a `0 why` arg names a MATERIALIZED ARTIFACT (037) rather than a render URL/route. True for a
 * path that carries a code-file extension OR lives under the default gitignored build cache
 * (`.ever-build/`). A URL (`https://…`), an absolute route (`/pricing`), or a bare route word is NOT an
 * artifact — those keep the render-trace path (additive discrimination; the render path is unchanged).
 */
export function looksLikeArtifactPath(arg: string): boolean {
  const v = arg.trim();
  if (v.length === 0) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return false; // a URL is a render target
  const norm = v.replace(/\\/g, "/");
  if (norm.startsWith(".ever-build/") || norm.includes("/.ever-build/")) return true;
  const lower = norm.toLowerCase();
  return ARTIFACT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export default class Why extends EverCommand {
  static override summary = "Explain a render's provenance — read-only by construction.";
  static override description =
    "Surfaces WHICH facts, skills, and data source produced a given render, plus the data/model/kit " +
    "triple. It is READ-ONLY by construction (FR-015, NFR-006): it appends nothing, writes nothing, " +
    "and opens no write path.";
  static override examples = [
    "0 why https://example.com/products/42",
    "0 why /pricing",
    "0 why .ever-build/agent/entry.ts",
  ];
  static override args = {
    url: Args.string({ description: "the rendered URL — or a materialized artifact path — to explain", required: true }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Why);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }

    // MATERIALIZED-ARTIFACT branch (037, additive): an arg that names a code artifact path resolves
    // its `Provenance` record (committed header → .ever/state.json → cache sidecar) — target, strategy,
    // sourceFacts, seed, dataVersion, model, the per-layer gate verdict, and status. READ-ONLY
    // (FR-022): `explainArtifact` reads those three records + nothing else, opening no write path.
    if (looksLikeArtifactPath(args.url)) {
      const artifactProvenance = await explainArtifact(ctx.cwd, args.url);
      return this.ok(artifactProvenance);
    }

    // RENDER branch (unchanged): READ the most recent GenerationTrace for `args.url` from the on-disk
    // trace sink (§15.2) and resolve its SourceRef[] grounding into provenance — facts, skills,
    // data-source, and the data/model/kit triple. The read is provenance-only; `why` MUST NOT open a
    // write path (FR-015): `explainUrl` reads the trace log + nothing else, and never resolves a
    // Git/secrets write socket.
    const provenance = await explainUrl(ctx.cwd, args.url);
    return this.ok(provenance);
  }
}
