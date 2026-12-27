/**
 * @ever-zero/shadow · shadow-renderer.ts — deterministic owner-only shadow render (014-shadow-mode; T037).
 *
 * §24.6 / FR-009 / NFR-003 / NFR-005. Implements the core `ShadowRenderer`. `render(route)` lowers a
 * learned route to a `ShadowRender` through the standard DETERMINISTIC render path: it builds a stable
 * json-render IR from the route's extracted data and lowers it via the INJECTED `RenderEngine` token
 * (the renderer NEVER imports json-render directly — NFR-003). The render carries its determinism key
 * `(intent, dataVersion, seed)`, all derived purely from the route, so the same input yields
 * BYTE-IDENTICAL output across runs (the property the parity scorer depends on).
 *
 * The render is published only on the owner-only `ShadowDomain` (NFR-005): `isVisitorAllowed` admits
 * the owner (an `x-ever-owner` marker) and DENIES an ordinary visitor (FR-009) — the runtime mounts
 * this guard in front of the shadow domain so a render never leaks to the public.
 */

import type { RenderEngine } from "@ever-zero/core";
import type { LearnedRoute, ShadowDomain, ShadowRender } from "@ever-zero/core/shadow";

/** Options for {@link createShadowRenderer}. */
export interface ShadowRendererOptions {
  /** The deterministic render engine, INJECTED (json-render IR lowering; never imported here). */
  readonly engine: RenderEngine;
  /** The owner-only domain shadow renders are published on (NFR-005). */
  readonly shadowDomain: ShadowDomain;
  /** The tenant this renderer scopes output to (FR-015). REQUIRED. */
  readonly tenantId: string;
  /**
   * The header marking an owner request to the shadow domain. Defaults to `x-ever-owner`; the runtime
   * sets it after the owner clears auth, so an ordinary visitor (who cannot set it past the edge) is
   * denied (FR-009). Injectable so a deployment can rename the marker.
   */
  readonly ownerHeader?: string;
}

/** The deterministic json-render IR node the engine lowers. Pure projection of the route — no clock,
 *  no randomness — so `(intent, dataVersion, seed)` fully determines it (NFR-003). */
interface ShadowIR {
  readonly type: "shadow.route";
  readonly routePattern: string;
  readonly intent: string;
  readonly dataVersion: string;
  readonly seed: string;
  readonly data: unknown;
}

/**
 * A small, stable, order-insensitive content hash (FNV-1a over a canonical JSON encoding). Used to
 * derive `dataVersion`/`seed` so the SAME extracted data always yields the SAME key, and a changed
 * data shape yields a new one — the §35/NFR-003 data-version semantics without a crypto dependency.
 */
function stableHash(value: unknown): string {
  const json = canonicalJson(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i += 1) {
    h ^= json.charCodeAt(i);
    // FNV-1a 32-bit prime multiply, kept in uint32 via Math.imul.
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Canonical JSON with object keys sorted, so two equal-but-differently-ordered objects hash alike. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** Coerce the engine's (typed-`unknown`, optionally-absent) render result to a string. The injected
 *  RenderEngine lowers the IR to output; if a (mis-configured) engine omits `render`, we fall back to
 *  a deterministic JSON projection so the renderer still produces stable output. */
function lower(engine: RenderEngine, ir: ShadowIR): string {
  const out = engine.render ? engine.render(ir) : undefined;
  if (typeof out === "string") return out;
  if (out === undefined || out === null) return JSON.stringify(ir);
  return String(out);
}

export function createShadowRenderer(opts: ShadowRendererOptions): {
  render(route: LearnedRoute): Promise<ShadowRender>;
  isVisitorAllowed(req: Request): boolean;
} {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createShadowRenderer requires a non-empty tenantId (FR-015).");
  }
  if (opts.engine === null || typeof opts.engine !== "object") {
    throw new TypeError("@ever-zero/shadow: createShadowRenderer requires an injected RenderEngine (NFR-003).");
  }
  const ownerHeader = (opts.ownerHeader ?? "x-ever-owner").toLowerCase();

  return {
    async render(route: LearnedRoute): Promise<ShadowRender> {
      // The determinism key is derived PURELY from the route (NFR-003): the intent is the route
      // pattern, the dataVersion is a stable hash of the extracted data, and the seed is a stable hash
      // of (pattern, dataVersion) — so the same route renders byte-identically every time.
      const intent = route.routePattern;
      const dataVersion = stableHash(route.extractedData);
      const seed = stableHash([route.routePattern, dataVersion]);

      const ir: ShadowIR = {
        type: "shadow.route",
        routePattern: route.routePattern,
        intent,
        dataVersion,
        seed,
        data: route.extractedData,
      };

      const output = lower(opts.engine, ir);

      return {
        routePattern: route.routePattern,
        tenantId: opts.tenantId,
        output,
        intent,
        dataVersion,
        seed,
      };
    },

    isVisitorAllowed(req: Request): boolean {
      // Owner-only (FR-009/NFR-005): admit only a request carrying the owner marker. An ordinary
      // visitor cannot set this header past the edge, so they are denied access to the shadow domain.
      const marker = req.headers.get(ownerHeader);
      return marker !== null && marker.toLowerCase() === "true";
    },
  };
}
