/**
 * Runtime seam — the §24.5 standard request pipeline + the §10 tag invalidation, as an INJECTABLE
 * FAKE that mirrors the real 003-runtime-lifecycle contract (resolve → ground → cache probe → Tier-2
 * fill → project → cache). CON-001: NOT a parallel render/cache path — it is swapped for the real
 * runtime + two-layer cache behind a flag (T029) once that feature lands. What it pins here is the
 * jobs-specific request/projection/invalidation surface the example asserts against
 * (contracts/jobs-routes.contract.ts; FR-009/010/015/016/017/019, NFR-007).
 *
 * v2 note: bi-modal projection includes MCP as a first-class audience (`0 add mcp`) — there is no
 * "MCP apps deferred" stance here (§41E/§41F, FR-017).
 */

import type {
  Audience,
  CacheKey,
  DataPushScope,
  InvalidationResult,
  JobRecord,
  JobsPlan,
  Projection,
  RenderPolicy,
  ResolvedRequest,
} from "../contracts.js";

// Type-only bridge to the REAL composing feature (003-runtime-lifecycle). This fake stands in for the
// standard pipeline + two-layer cache (CON-001): when 003 lands, it is swapped for the real runtime
// behind a flag (T029). The reference below is a TYPE-ONLY workspace edge — never a vendor import —
// and the assertion proves the example's Audience shape lines up with the runtime's authoritative
// contract so the two never drift. (The runtime's CacheKey is intentionally richer — it carries a
// resolved Intent + VisitorClass object; the example pins only the flat key fields it asserts on.)
import type { Audience as RuntimeAudience } from "@ever-zero/runtime";

// Compile-time assertion: the example's local Audience is exactly the runtime's (no drift).
type _AudienceMirrors = [Audience] extends [RuntimeAudience]
  ? [RuntimeAudience] extends [Audience]
    ? true
    : never
  : never;
const _audienceMirrors: _AudienceMirrors = true;
void _audienceMirrors;

export interface RuntimeSeam {
  resolve(
    url: string,
    audience: Audience,
    visitorClass: string,
  ): ResolvedRequest;
  /** Build the ONE plan for a route from the grounded records (Tier-2 fill target). */
  plan(route: "/jobs" | "/jobs/:id", records: JobRecord[]): JobsPlan;
  /** Project the SAME plan to every audience — no separately authored feed (FR-017). */
  project(plan: JobsPlan, audience: Audience): Projection;
  /** A jobs/ push tag-invalidates only /jobs + /jobs/:id; a .ever/ push invalidates nothing (FR-015). */
  invalidateOnPush(scope: DataPushScope): InvalidationResult;
  /** Build the cache key (Listing 3) for a request + dataVersion — identity NEVER enters it. */
  cacheKeyFor(req: ResolvedRequest, dataVersion: string): CacheKey;
  renderPolicy: RenderPolicy;
}

const MODEL_VERSION = "mock-model-1";
const KIT_VERSION = "1.0.0";

/** Stable, deterministic plan id from (route, sorted record ids) — same input → same id (Principle 3). */
function planIdFor(route: string, records: JobRecord[]): string {
  const ids = records
    .map((r) => r.id)
    .sort()
    .join(",");
  return `plan:${route}:${ids}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function createRuntimeFake(): RuntimeSeam {
  const renderPolicy: RenderPolicy = {
    // crawler + anonymous → the canonical, shared-cache render (max hit-rate + SEO stability, FR-019).
    canonicalShared(req: ResolvedRequest): boolean {
      return (
        req.audience === "crawler" ||
        req.visitorClass === "anon" ||
        req.visitorClass === ""
      );
    },
    // A personalized render lives in a per-(route, visitorClass) namespace; never the shared key.
    personalizedNamespace(req: ResolvedRequest): string | null {
      if (this.canonicalShared(req)) return null;
      return `${req.route}::${req.visitorClass}`;
    },
  };

  function resolve(
    url: string,
    audience: Audience,
    visitorClass: string,
  ): ResolvedRequest {
    const path = url.replace(/^https?:\/\/[^/]+/, "") || "/";
    const isDetail = /^\/jobs\/[^/]+$/.test(path);
    return {
      route: isDetail ? "/jobs/:id" : "/jobs",
      intent: isDetail ? "show-job" : "list-jobs",
      audience,
      visitorClass: visitorClass || "anon",
    };
  }

  function plan(
    route: "/jobs" | "/jobs/:id",
    records: JobRecord[],
  ): JobsPlan {
    return {
      planId: planIdFor(route, records),
      route,
      grounded: true,
      records,
    };
  }

  function project(plan: JobsPlan, audience: Audience): Projection {
    const cards = plan.records.map((r) => r.fields);
    switch (audience) {
      case "agent-md": {
        const body =
          `# Jobs\n\n` +
          cards
            .map(
              (c) =>
                `## ${c.title}\n- Location: ${c.location}\n- Team: ${c.team}\n- Seniority: ${c.seniority}\n- Apply: ${c.applyUrl}`,
            )
            .join("\n\n");
        return { audience, body };
      }
      case "agent-json": {
        return { audience, body: JSON.stringify({ jobs: cards }) };
      }
      case "mcp": {
        // The same plan, exposed as an MCP resource listing (`0 add mcp`, §41F, FR-017).
        return {
          audience,
          body: JSON.stringify({
            resource: `mcp://jobs${plan.route === "/jobs/:id" ? "/:id" : ""}`,
            jobs: cards,
          }),
        };
      }
      case "crawler":
      case "human-html":
      default: {
        const items = cards
          .map(
            (c) =>
              `<li class="job-card"><h2>${escapeHtml(c.title)}</h2>` +
              `<p>${escapeHtml(c.location)} · ${escapeHtml(c.team)} · ${escapeHtml(c.seniority)}</p>` +
              `<a href="${escapeHtml(c.applyUrl)}">Apply</a></li>`,
          )
          .join("");
        const body = `<main><h1>Jobs</h1><ul class="jobs-board">${items}</ul></main>`;
        // The canonical render carries JobPosting structured data (FR-019).
        return audience === "crawler"
          ? { audience, body, structuredData: "JobPosting" }
          : { audience, body, structuredData: "JobPosting" };
      }
    }
  }

  function invalidateOnPush(scope: DataPushScope): InvalidationResult {
    if (scope.kind === "ever-artifact") {
      // A self-improvement write-back to a GENERATED .ever/ artifact (demand rollup, distilled
      // template) recomputes NOTHING for jobs/ content and invalidates NO content route — otherwise
      // prebake would invalidate the very content it just optimized. (GOVERNANCE: exclude generated.)
      return {
        recomputedJobsDataVersion: false,
        tag: null,
        invalidatedRoutes: [],
        rebuildRequired: false,
      };
    }
    // A push to SOURCE guidance under .ever/ (e.g. .ever/instructions.md — operator-authored facts /
    // guidance) OR to jobs/ content recomputes the jobs/ dataVersion and tag-drops ONLY /jobs + the
    // affected /jobs/:id keys (GOVERNANCE: include source guidance). Source guidance shapes the
    // rendered content just like content does, so it is a SOURCE, not a generated artifact. Unaffected
    // routes untouched; no rebuild/redeploy (FR-009/010/015).
    return {
      recomputedJobsDataVersion: true,
      tag: "jobs",
      invalidatedRoutes: ["/jobs", "/jobs/:id"],
      rebuildRequired: false,
    };
  }

  function cacheKeyFor(
    req: ResolvedRequest,
    dataVersion: string,
  ): CacheKey {
    // identity NEVER enters the key — only the coarse visitorClass (FR-019, NFR-007, Appendix F).
    return {
      route: req.route,
      intent: req.intent,
      audience: req.audience,
      visitorClass: renderPolicy.canonicalShared(req) ? "anon" : req.visitorClass,
      dataVersion,
      modelVersion: MODEL_VERSION,
      kitVersion: KIT_VERSION,
    };
  }

  return {
    resolve,
    plan,
    project,
    invalidateOnPush,
    cacheKeyFor,
    renderPolicy,
  };
}
