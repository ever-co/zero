/**
 * Behavioral vitest suite for @ever-zero/kit-html (feature 004-render-ir + 016-policy-gate + 018).
 *
 * Exercises the REAL exported surface — the catalog → guardrail → validate → repair/fallback →
 * project/stream → inert-HTML-lower chain plus the policy gate and output-mode seam. Several spec
 * acceptance scenarios are tagged inline ([Acceptance N]).
 *
 * All "external" inputs are small in-test fakes: a fake `Output` (the core planning unit) via
 * `makeOutput`, a catalog whose prop schema is a hand-rolled Standard Schema (sync, async, and
 * failing variants), an async-iterable chunk source for streaming, and an injected `now()` clock +
 * `resolveDeps`/`onEvent` stubs for the policy gate. No network, model, git, or filesystem.
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  // catalog + guardrail
  CatalogError,
  defineCatalog,
  defaultCatalog,
  buildGuardrail,
  // IR helpers
  isUINode,
  isUIPlan,
  walk,
  hasInteractivity,
  nodeFromCore,
  planFromCore,
  // engine
  validatePlan,
  validatePlanAsync,
  repairOrFallback,
  safeTemplate,
  streamPlan,
  project,
  projectJson,
  projectMarkdown,
  createRenderEngine,
  asCoreRenderEngine,
  createCatalogIrSchema,
  // renderer
  renderHtml,
  DEFAULT_TEMPLATES,
  planNeedsHydration,
  escapeHtml,
  escapeAttr,
  safeHref,
  kitVersion,
  createRenderer,
  createSiteRendererPlugin,
  createAppIslandsRendererPlugin,
  synthesizeIslandModuleId,
  ISLAND_MODULE_PREFIX,
  // output-mode seam
  resolveOutputMode,
  hydrationFor,
  createRendererRegistry,
  // output-mode RenderEngine adapter (018, FR-010) + maturity read-out (FR-013)
  createOutputModeRenderEngine,
  createDefaultRendererRegistry,
  lowerWithRegistry,
  // policy gate (016)
  STRICT,
  BALANCED,
  TRUSTED,
  resolveProfile,
  assertMonotone,
  analyze,
  computeSri,
  verifyDep,
  buildManifest,
  createPolicyGate,
  // policy gate (016) — hardening helpers
  estimateNodeCount,
  importRoot,
  redactStringsAndComments,
  isSri,
  sriAlgorithm,
  DEFAULT_SRI_ALGORITHM,
  // catalog membership (safe, own-property only)
  getComponentDef,
  isOnCatalog,
  // plugin entry
  createKitHtmlPlugin,
  kitHtmlPlugin,
  // placement axis (026)
  createPlacementDecider,
  resolvePlacementProfile,
  assertPlacementInvariants,
  STRICT_PLACEMENT,
  BALANCED_PLACEMENT,
  TRUSTED_PLACEMENT,
  PLACEMENT_FLOOR,
  DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES,
  // SandboxProvider seam (NFR-005 RESOLVED): the OSS default server-sandbox backend (node:vm).
  DEFAULT_SERVER_SANDBOX_BACKEND,
  // declarative placement config (FR-020): site-level default + per-route override
  loadPlacementConfig,
  // per-route declarative `execution:` opt-in reader (FR-018/FR-019/FR-020)
  loadRoutePlacement,
  resolvePlacementOnUnenforceableTrustedTypes,
  PlacementConfigError,
  // MCP-Apps projection (025)
  projectMcpApp,
  wireTools,
  decideVisibility,
  deriveCsp,
  CspDerivationError,
  MCP_APP_MIME,
  // concrete RenderKit lowering (§58/025) — the no-iframe lowering reusers delegate to
  createRenderKit,
  renderInertDataFallback,
  KIT_HTML_UI_BRIDGE_BOOT,
  KIT_HTML_INERT_PLAN_ID,
  // self-healing codegen loop (029)
  createHealController,
  createKitFallbackSeam,
  isRepromptable,
  paramsForAttempt,
  buildValidateError,
  buildRepromptFeedback,
  withReprompt,
  DEFAULT_REPROMPT_DETAIL_CAP,
  modelVersionString,
  // declarative heal-policy loader (029 T029)
  loadHealPolicy,
  DEFAULT_HEAL_POLICY,
  DEFAULT_HEAL_MAX_ATTEMPTS,
  HealPolicyError,
} from "../index.js";

import type {
  ClientRuntimeCapabilities,
  PlacementProfile,
  PlacementRequest,
  PlacementEvent,
  LoadedPlacementConfig,
  LoadedRoutePlacement,
  GatePass,
  // SandboxProvider seam (NFR-005 RESOLVED) + the expanded ServerSandbox contract.
  ServerSandbox,
  ServerSandboxResult,
  ServerSandboxBackend,
  SandboxLimits,
  SandboxProvider,
  Host,
} from "../index.js";
import type {
  HealContext,
  HealControllerDeps,
  CompileError,
  HealedArtifact,
  HealEvent,
  EscalationPolicy,
  RepromptFeedback,
  CacheKey,
} from "../index.js";
import type { McpAppsProjectionInput, McpTool } from "../index.js";

import { makeOutput, brandUntrusted, type StandardSchema } from "@ever-zero/core";
import type { Untrusted } from "@ever-zero/core";
import type { Catalog } from "../catalog/catalog.js";
import type { UINode, UIPlan } from "../ir/ir-types.js";
import type {
  GeneratedCode,
  GateContext,
  BannedPatternSet,
  ModuleAllowlist,
  NetworkAllowlist,
  Budget,
} from "../policy/types.js";
import type { LowerResult } from "../output-mode/renderer-plugin.js";

// ---------------------------------------------------------------------------
// In-test fakes / helpers
// ---------------------------------------------------------------------------

/** A minimal hand-rolled Standard Schema that accepts a `{ title: string }` object. */
function titleSchema(): StandardSchema<unknown> {
  return {
    "~standard": {
      version: 1,
      vendor: "test-fake",
      validate(value: unknown) {
        const ok =
          typeof value === "object" &&
          value !== null &&
          typeof (value as { title?: unknown }).title === "string";
        return ok
          ? { value }
          : { issues: [{ message: "title must be a string" }] };
      },
    },
  } as StandardSchema<unknown>;
}

/** An ASYNC Standard Schema variant (returns a Promise) to exercise the sync/async split. */
function asyncTitleSchema(): StandardSchema<unknown> {
  return {
    "~standard": {
      version: 1,
      vendor: "test-fake-async",
      async validate(value: unknown) {
        const ok =
          typeof value === "object" &&
          value !== null &&
          typeof (value as { title?: unknown }).title === "string";
        return ok ? { value } : { issues: [{ message: "title must be a string" }] };
      },
    },
  } as StandardSchema<unknown>;
}

/**
 * A Standard Schema that ALSO exposes the v1.1 `~standard.jsonSchema` introspection surface
 * (`StandardJSONSchemaV1`), returning the given top-level property keys. Exercises the PREFERRED
 * jsonSchema prop-key path in the catalog guardrail — the path that supersedes Zod `_def.shape`
 * duck-typing. `throws` makes the converter throw (unsupported target) to drive the defensive
 * fallback; `zodShapeKey` also attaches a Zod-style `_def.shape` to assert precedence / fallback.
 */
function jsonSchemaSchema(
  keys: readonly string[],
  opts: { throws?: boolean; zodShapeKey?: string } = {},
): StandardSchema<unknown> {
  const schema: Record<string, unknown> = {
    "~standard": {
      version: 1,
      vendor: "test-fake-jsonschema",
      validate: (value: unknown) => ({ value }),
      jsonSchema: {
        input: (_opts: { target: string }): Record<string, unknown> => {
          if (opts.throws) throw new Error("target not supported");
          return {
            type: "object",
            properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
          };
        },
      },
    },
  };
  if (opts.zodShapeKey) {
    schema._def = { shape: { [opts.zodShapeKey]: {} } };
  }
  return schema as unknown as StandardSchema<unknown>;
}

/** A small but real catalog built with the public `defineCatalog`. */
function makeTestCatalog(): Catalog {
  return defineCatalog({
    id: "test.kit",
    version: "2.1.0",
    components: {
      Hero: { name: "Hero", props: titleSchema() },
      Button: { name: "Button", props: titleSchema(), interactive: true },
    },
    actions: {
      submit: { name: "submit", input: titleSchema() },
    },
  });
}

function plan(root: UINode, catalog: Catalog): UIPlan {
  return { root, catalogId: catalog.id, catalogVersion: catalog.version };
}

/**
 * Construct an `Untrusted<GeneratedCode>` — the model-authored code the policy gate inspects.
 * The gate accepts `Untrusted<GeneratedCode>` ({ source, origin }); it is branded (never validated
 * /executed) input, so `brandUntrusted` is the correct constructor — NOT `makeOutput` (which builds
 * an `Output`/IR plan, a different shape entirely).
 */
function genCode(
  source: string,
  origin: GeneratedCode["origin"] = "tier-3",
): Untrusted<GeneratedCode> {
  return brandUntrusted({ source, origin });
}

/** Wrap an array as an async-iterable of stream chunks. */
async function* asChunks(items: readonly unknown[]): AsyncIterable<unknown> {
  for (const item of items) yield item;
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of it) out.push(v);
  return out;
}

// ===========================================================================
// Catalog + guardrail — [Acceptance 1]
// ===========================================================================

describe("defineCatalog + catalog.prompt() guardrail", () => {
  it("[Acceptance 1] enumerates exactly the catalog components and nothing else", () => {
    const catalog = makeTestCatalog();
    const guardrail = catalog.prompt();

    expect(guardrail.catalogVersion).toBe("2.1.0");
    // Enumerates the two permitted components, by name.
    expect(guardrail.text).toContain("Hero");
    expect(guardrail.text).toContain("Button");
    // Components NOT in the catalog never appear.
    expect(guardrail.text).not.toContain("Marquee");
    // Forbids anything outside the catalog explicitly.
    expect(guardrail.text.toLowerCase()).toContain("forbidden");
    // Lists the permitted action (for event interactivity marks).
    expect(guardrail.text).toContain("submit");
  });

  it("buildGuardrail is pure/deterministic for the same catalog", () => {
    const catalog = makeTestCatalog();
    expect(buildGuardrail(catalog).text).toBe(buildGuardrail(catalog).text);
  });

  it("introspects Zod prop keys for the default catalog guardrail", () => {
    // The default catalog uses Zod object schemas; the guardrail surfaces top-level prop keys.
    const text = defaultCatalog.prompt().text;
    expect(text).toContain("Hero");
    expect(text).toContain("title"); // Zod shape introspection
    expect(text).toContain("interactive"); // JobsBoard is marked interactive
  });

  it("introspects prop keys via the Standard-Schema jsonSchema surface (sorted, preferred path)", () => {
    // A validator that exposes the v1.1 `~standard.jsonSchema.input` converter: the guardrail reads
    // its top-level `properties` keys structurally and surfaces them sorted for determinism.
    const catalog = defineCatalog({
      id: "json.kit",
      version: "1.0.0",
      components: {
        Card: { name: "Card", props: jsonSchemaSchema(["title", "body", "footer"]) },
      },
    });
    expect(catalog.prompt().text).toContain("props: { body, footer, title }");
  });

  it("prefers the jsonSchema surface over Zod `_def.shape` when both are present", () => {
    const catalog = defineCatalog({
      id: "both.kit",
      version: "1.0.0",
      components: {
        Card: {
          name: "Card",
          props: jsonSchemaSchema(["alpha", "beta"], { zodShapeKey: "zodOnly" }),
        },
      },
    });
    const text = catalog.prompt().text;
    expect(text).toContain("alpha");
    expect(text).toContain("beta");
    expect(text).not.toContain("zodOnly"); // jsonSchema path wins; the Zod path is never consulted
  });

  it("falls back to Zod `_def.shape` when the jsonSchema converter throws (unsupported target)", () => {
    const catalog = defineCatalog({
      id: "fallback.kit",
      version: "1.0.0",
      components: {
        Card: {
          name: "Card",
          props: jsonSchemaSchema([], { throws: true, zodShapeKey: "fallbackKey" }),
        },
      },
    });
    // Converter threw → defensive catch → Zod `_def.shape` fallback surfaces its key.
    expect(catalog.prompt().text).toContain("fallbackKey");
  });

  it("rejects a malformed catalog at authoring time (CatalogError)", () => {
    // key !== def.name
    expect(() =>
      defineCatalog({
        id: "bad",
        version: "1.0.0",
        components: { Hero: { name: "NotHero", props: titleSchema() } },
      }),
    ).toThrow(CatalogError);

    // missing version
    expect(() =>
      defineCatalog({ id: "bad", version: "", components: {} }),
    ).toThrow(/version is required/);

    // prop schema is not a Standard Schema
    expect(() =>
      defineCatalog({
        id: "bad",
        version: "1.0.0",
        components: { Hero: { name: "Hero", props: {} as never } },
      }),
    ).toThrow(/Standard-Schema/);
  });

  it("freezes the returned catalog (closed set)", () => {
    const catalog = makeTestCatalog();
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog.components)).toBe(true);
  });
});

// ===========================================================================
// IR type guards + walk
// ===========================================================================

describe("IR helpers (ir-types)", () => {
  it("isUINode / isUIPlan structural guards", () => {
    expect(isUINode({ component: "Hero", props: {} })).toBe(true);
    expect(isUINode({ props: {} })).toBe(false);
    expect(isUINode(null)).toBe(false);

    const good = plan({ component: "Hero", props: {} }, makeTestCatalog());
    expect(isUIPlan(good)).toBe(true);
    expect(isUIPlan({ catalogId: "x" })).toBe(false);
  });

  it("walk yields root-first depth-first; hasInteractivity detects marked nodes", () => {
    const root: UINode = {
      component: "Hero",
      props: {},
      children: [
        { component: "Button", props: {}, interactivity: [{ kind: "event", action: "submit" }] },
        { component: "Hero", props: {} },
      ],
    };
    const names = [...walk(root)].map((n) => n.component);
    expect(names).toEqual(["Hero", "Button", "Hero"]);
    expect(hasInteractivity(root)).toBe(true);
    expect(hasInteractivity({ component: "Hero", props: {} })).toBe(false);
  });
});

// ===========================================================================
// Validation — [Acceptance 2], rules R1 (off-catalog) + R2 (prop-invalid) + R4 (partial)
// ===========================================================================

describe("validatePlan", () => {
  const catalog = makeTestCatalog();

  it("accepts an on-catalog plan with valid props", () => {
    const result = validatePlan(
      plan({ component: "Hero", props: { title: "Hi" } }, catalog),
      catalog,
    );
    expect(result.ok).toBe(true);
  });

  it("[Acceptance 2 / R1] REJECTS a node whose component is not in the catalog", () => {
    const result = validatePlan(
      plan({ component: "Marquee", props: {} }, catalog),
      catalog,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("off-catalog");
      expect(result.detail).toContain("Marquee");
    }
  });

  it("[R2] REJECTS a node whose props fail the component schema", () => {
    const result = validatePlan(
      plan({ component: "Hero", props: { title: 123 } }, catalog),
      catalog,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("prop-invalid");
  });

  it("[R4] a _partial node skips prop-completeness validation", () => {
    const result = validatePlan(
      plan({ component: "Hero", props: {}, _partial: true }, catalog),
      catalog,
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a structurally-empty plan (no root)", () => {
    const result = validatePlan({} as UIPlan, catalog);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("structural");
  });

  it("walks children and rejects an off-catalog descendant", () => {
    const result = validatePlan(
      plan(
        {
          component: "Hero",
          props: { title: "ok" },
          children: [{ component: "Ghost", props: {} }],
        },
        catalog,
      ),
      catalog,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("off-catalog");
  });

  it("sync validation DEFERS an async prop schema (treated as ok), async validation enforces it", async () => {
    const asyncCatalog = defineCatalog({
      id: "async.kit",
      version: "1.0.0",
      components: { Hero: { name: "Hero", props: asyncTitleSchema() } },
    });
    const bad = plan({ component: "Hero", props: { title: 5 } }, asyncCatalog);

    // Sync entry cannot await — the async schema is deferred, so it passes the sync gate.
    expect(validatePlan(bad, asyncCatalog).ok).toBe(true);
    // Async entry awaits and catches the prop violation.
    const asyncResult = await validatePlanAsync(bad, asyncCatalog);
    expect(asyncResult.ok).toBe(false);
    if (!asyncResult.ok) expect(asyncResult.reason).toBe("prop-invalid");
  });
});

// ===========================================================================
// Repair / fallback — [Acceptance 7], rule R5 (broken render never delivered)
// ===========================================================================

describe("repairOrFallback + safeTemplate", () => {
  const catalog = makeTestCatalog();

  it("[Acceptance 7] prunes an off-catalog CHILD but keeps valid siblings", () => {
    const repaired = repairOrFallback(
      plan(
        {
          component: "Hero",
          props: { title: "keep me" },
          children: [
            { component: "Ghost", props: {} }, // off-catalog → pruned
            { component: "Button", props: { title: "ok" } }, // valid → kept
          ],
        },
        catalog,
      ),
      catalog,
    );
    const names = [...walk(repaired.root)].map((n) => n.component);
    expect(names).toContain("Hero");
    expect(names).toContain("Button");
    expect(names).not.toContain("Ghost");
    // Repaired plan must itself validate.
    expect(validatePlan(repaired, catalog).ok).toBe(true);
  });

  it("[Acceptance 7] degrades a prop-invalid node to _partial rather than dropping it", () => {
    const repaired = repairOrFallback(
      plan({ component: "Hero", props: { title: 999 } }, catalog),
      catalog,
    );
    expect(repaired.root.component).toBe("Hero");
    expect(repaired.root._partial).toBe(true);
    expect(validatePlan(repaired, catalog).ok).toBe(true);
  });

  it("[Acceptance 7 / R5] falls back to a safe template when the ROOT is off-catalog", () => {
    const repaired = repairOrFallback(
      plan({ component: "TotallyUnknown", props: {} }, catalog),
      catalog,
    );
    // Root is replaced with a first-component safe placeholder; the plan is valid.
    expect(catalog.components[repaired.root.component]).toBeDefined();
    expect(validatePlan(repaired, catalog).ok).toBe(true);
  });

  it("safeTemplate picks the first component (sorted) and is deterministic", () => {
    const t1 = safeTemplate(catalog);
    const t2 = safeTemplate(catalog);
    // Sorted component names: Button < Hero.
    expect(t1.root.component).toBe("Button");
    expect(t1.root._partial).toBe(true);
    expect(t1).toEqual(t2);
  });

  it("safeTemplate carries source.meta when provided", () => {
    const t = safeTemplate(catalog, {
      ...plan({ component: "Hero", props: {} }, catalog),
      meta: { intent: "careers" },
    });
    expect(t.meta).toEqual({ intent: "careers" });
  });
});

// ===========================================================================
// Projection — [Acceptance 5] one plan → HTML / JSON / Markdown without re-planning
// ===========================================================================

describe("project (audience projections)", () => {
  const catalog = makeTestCatalog();
  const p = plan(
    {
      component: "Hero",
      props: { title: "Careers" },
      children: [{ component: "Button", props: { title: "Apply" } }],
    },
    catalog,
  );

  it("[Acceptance 5] projects the SAME plan to all three audiences", () => {
    const html = project(p, "human-html");
    const json = project(p, "agent-json");
    const md = project(p, "agent-markdown");

    expect(html.audience).toBe("human-html");
    expect(html.body).toContain("Careers");

    expect(json.audience).toBe("agent-json");
    expect(JSON.parse(json.body).catalogId).toBe("test.kit");

    expect(md.audience).toBe("agent-markdown");
    expect(md.body).toContain("**Hero**");
    expect(md.body).toContain("**Button**");
  });

  it("projectJson is canonical (sorted keys) and deterministic", () => {
    expect(projectJson(p)).toBe(projectJson(p));
    // Top-level keys appear in sorted order: catalogId before catalogVersion before root.
    const body = projectJson(p);
    expect(body.indexOf('"catalogId"')).toBeLessThan(body.indexOf('"catalogVersion"'));
    expect(body.indexOf('"catalogVersion"')).toBeLessThan(body.indexOf('"root"'));
  });

  it("projectMarkdown summarizes props and marks partial nodes", () => {
    const md = projectMarkdown(
      plan({ component: "Hero", props: { title: "X" }, _partial: true }, catalog),
    );
    expect(md).toContain('title="X"');
    expect(md).toContain("_(partial)_");
  });

  it("throws on an unsupported audience (exhaustiveness guard)", () => {
    expect(() => project(p, "nonsense" as never)).toThrow(/unsupported audience/);
  });
});

// ===========================================================================
// Streaming heal-on-partial — [Acceptance 6], rule R4
// ===========================================================================

describe("streamPlan (incremental parse + heal)", () => {
  const catalog = makeTestCatalog();

  it("[Acceptance 6] yields progressively-complete plans from partial snapshots", async () => {
    const snapshots = await collect(
      streamPlan(
        asChunks([
          { root: { component: "Hero", props: {} } }, // half-arrived: known fields only
          { root: { component: "Hero", props: { title: "Careers" } } }, // props arrive
        ]),
        catalog,
      ),
    );
    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    const last = snapshots[snapshots.length - 1]!;
    expect(last.root.component).toBe("Hero");
    expect(last.root.props.title).toBe("Careers");
    expect(last.catalogId).toBe("test.kit");
  });

  it("marks an off-catalog (not-yet-known) node _partial rather than blocking", async () => {
    const snapshots = await collect(
      streamPlan(asChunks([{ root: { component: "Unknown", props: {} } }]), catalog),
    );
    const last = snapshots[snapshots.length - 1]!;
    expect(last.root._partial).toBe(true);
  });

  it("applies a JSON-Patch-style delta onto the accumulator", async () => {
    const snapshots = await collect(
      streamPlan(
        asChunks([
          { root: { component: "Hero", props: {} } },
          { op: "replace", path: "/root/props/title", value: "Patched" },
        ]),
        catalog,
      ),
    );
    const last = snapshots[snapshots.length - 1]!;
    expect(last.root.props.title).toBe("Patched");
  });

  it("does not yield before a usable root has arrived", async () => {
    const snapshots = await collect(
      streamPlan(asChunks([{ catalogId: "test.kit" }]), catalog),
    );
    expect(snapshots).toEqual([]);
  });
});

// ===========================================================================
// Inert HTML renderer — [Acceptance 3], NFR-005 (no iframes), escaping
// ===========================================================================

describe("renderHtml (inert HTML + island hooks)", () => {
  const catalog = makeTestCatalog();

  it("[Acceptance 3] hydrates ONLY plan-marked interactive nodes, never an iframe", () => {
    const p = plan(
      {
        component: "Hero",
        props: { title: "Top" },
        children: [
          {
            component: "Button",
            props: { title: "Apply" },
            interactivity: [{ kind: "event", action: "submit" }],
          },
          { component: "Hero", props: { title: "Static" } }, // not interactive
        ],
      },
      catalog,
    );
    const { html, hydrate } = renderHtml(p);

    // No iframe ever (Constitution P6 / AbsoluteFloor.noIframeEver).
    expect(html).not.toContain("<iframe");
    // Inert: no executable generated <script>.
    expect(html).not.toContain("<script");
    // Exactly one island hook point (the Button), exposed declaratively.
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-action="submit"');
    expect(hydrate).toHaveLength(1);
    expect(planNeedsHydration(p)).toBe(true);
  });

  it("escapes model-derived text so it cannot break out of markup (XSS choke point)", () => {
    const { html } = renderHtml(
      plan({ component: "Hero", props: { title: '<img src=x onerror="alert(1)">' } }, catalog),
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("neutralizes an active-scheme href to '#' (active scheme never reaches a live href)", () => {
    const { html } = renderHtml(
      plan(
        {
          component: "Hero",
          props: { title: "x", href: "javascript:alert(1)" },
        },
        catalog,
      ),
    );
    // The live <a> href is neutralized to "#".
    expect(html).toContain('href="#"');
    // The active scheme NEVER reaches a live `<a ... href="...">`. (It survives only as inert,
    // escaped data-prop-*/visible-text carriage, which cannot execute — that's the inert contract.)
    expect(html).not.toMatch(/<a\b[^>]*\bhref="javascript:/i);
  });

  it("keeps a safe relative href live", () => {
    const { html } = renderHtml(
      plan({ component: "Hero", props: { title: "x", href: "/jobs/staff-eng" } }, catalog),
    );
    expect(html).toContain('href="/jobs/staff-eng"');
  });

  it("is deterministic for fixed input (golden determinism)", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    expect(renderHtml(p).html).toBe(renderHtml(p).html);
  });

  it("inlines kit stylesheet assets as inert <style> (no external fetch)", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, { styles: [".hero{color:red}"] });
    expect(html).toContain("<style data-ever-kit-style>");
    expect(html).toContain(".hero{color:red}");
  });

  it("[gap #5] applies THEME tokens as CSS custom properties in the inert <style>", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, {
      theme: { color: { brand: "#0099ff" }, spacing: 8 },
      styles: [".hero{color:var(--color-brand)}"],
    });
    // The renderer now CONSUMES theme (it was only hashed before): tokens flatten to :root custom
    // properties inside the same inert <style>, and component CSS can reference them.
    expect(html).toContain("<style data-ever-kit-style>");
    expect(html).toContain(":root{");
    expect(html).toContain("--color-brand:#0099ff;");
    expect(html).toContain("--spacing:8;");
    expect(html).toContain(".hero{color:var(--color-brand)}");
    // Still inert — theme tokens never become executable markup.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
  });

  it("[gap #5] a theme alone (no styles) still emits a :root token block", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, { theme: { radius: "4px" } });
    expect(html).toContain("<style data-ever-kit-style>");
    expect(html).toContain("--radius:4px;");
  });

  it("[gap #5] theme token names/values are sanitized — a token cannot inject CSS or break out", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, {
      theme: { "evil}<>;{": "}</style><script>alert(1)</script>" },
    });
    // No raw </style> close, no executable <script>, no iframe — the inert/escaping contract holds.
    expect(html).not.toContain("</style><script>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<iframe");
  });

  it("[gap #5] injects kit SNIPPETS into the render as inert, non-executing <template>s", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, {
      snippets: { "JobsBoard.html": "<ul class='jobs'><li>Staff Eng</li></ul>" },
    });
    // The named snippet markup appears in the output, parked inside an inert <template> (the browser
    // never executes/displays a <template>'s contents until cloned) — so the snippet is CONSUMED.
    expect(html).toContain('data-ever-snippet="JobsBoard.html"');
    expect(html).toContain("<ul class='jobs'><li>Staff Eng</li></ul>");
    expect(html).toContain("data-ever-kit-snippets");
    // Inert: no executable script, never an iframe.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
  });

  it("[gap #5] surfaces EFFECTS as inert hydration hooks, NEVER an executing <script>", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const { html } = renderHtml(p, {
      effects: ["document.querySelector('.x').animate({})"],
    });
    // effects.js is "surfaced as hydration hooks only" (kit-assets.ts:8/17): the source rides inside
    // an inert, parked <template> hook the policy-gated runtime picks up — it NEVER executes here.
    expect(html).toContain("data-ever-kit-effects");
    expect(html).toContain('data-ever-effect-count="1"');
    expect(html).toContain("data-ever-effect");
    expect(html).toContain("document.querySelector('.x').animate({})");
    // Crucially: the effect source is NOT inlined as an executable <script>.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
  });

  it("[gap #5] consumes theme + snippets + effects together and stays deterministic", () => {
    const p = plan({ component: "Hero", props: { title: "X" } }, catalog);
    const assets = {
      theme: { color: { fg: "#111" } },
      styles: [".a{}"],
      snippets: { "a.html": "<b>a</b>" },
      effects: ["x()"],
    };
    const first = renderHtml(p, assets).html;
    const second = renderHtml(p, assets).html;
    expect(first).toBe(second); // golden determinism (NFR-001)
    expect(first).toContain("--color-fg:#111;");
    expect(first).toContain("<b>a</b>");
    expect(first).toContain("data-ever-kit-effects");
  });

  it("renders a _partial node and flags it without dropping it (R4)", () => {
    const { html } = renderHtml(
      plan({ component: "Hero", props: {}, _partial: true }, catalog),
    );
    expect(html).toContain('data-ever-partial="true"');
  });
});

// ===========================================================================
// Shadow-DOM ENCAPSULATION (016 FR-014, Acceptance-9) — additive, opt-in.
// `encapsulate: "shadow"` wraps the root + kit <style> in a DECLARATIVE shadow DOM so generated
// styles are scoped, while an inert light-DOM body copy stays crawlable (NFR-006). Default "none"
// is byte-identical to the prior output. Still inert, still escaped, NEVER an iframe (P6).
// ===========================================================================

describe("renderHtml Shadow-DOM encapsulation (016 FR-014)", () => {
  const catalog = makeTestCatalog();
  const p = () => plan({ component: "Hero", props: { title: "Indexable Heading" } }, catalog);

  it("DEFAULT is 'none' — byte-identical to the prior output (no shadow root, crawlable)", () => {
    // Omitting the option, and passing it explicitly as "none", both reproduce the prior markup.
    const base = renderHtml(p()).html;
    expect(renderHtml(p(), undefined, { encapsulate: "none" }).html).toBe(base);
    // The prior shape: a top-level <div data-ever-root>, no declarative shadow template.
    expect(base).toContain("data-ever-root");
    expect(base).not.toContain("shadowrootmode");
    expect(base).not.toContain("data-ever-encapsulated");
  });

  it("'shadow' wraps the render in a declarative <template shadowrootmode=\"open\"> (FR-014)", () => {
    const { html } = renderHtml(p(), undefined, { encapsulate: "shadow" });
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain('data-ever-encapsulated="shadow"');
    // The root <div> still carries its identity attributes.
    expect(html).toContain("data-ever-root");
  });

  it("scopes the kit <style> INSIDE the shadow template (style encapsulation)", () => {
    const { html } = renderHtml(p(), { styles: [".hero{color:red}"] }, { encapsulate: "shadow" });
    // The <style> appears, and it is inside the shadow template (before the template's close), so the
    // CSS is scoped to the shadow subtree rather than the document.
    const tplOpen = html.indexOf('<template shadowrootmode="open">');
    const tplClose = html.indexOf("</template>");
    const styleAt = html.indexOf("<style data-ever-kit-style>");
    expect(tplOpen).toBeGreaterThanOrEqual(0);
    expect(styleAt).toBeGreaterThan(tplOpen);
    expect(styleAt).toBeLessThan(tplClose);
    expect(html).toContain(".hero{color:red}");
  });

  it("emits an inert light-DOM body OUTSIDE the template so crawlers/no-DSD browsers index it (NFR-006)", () => {
    const { html } = renderHtml(p(), undefined, { encapsulate: "shadow" });
    // A light-DOM copy carriage exists outside the shadow template…
    expect(html).toContain("data-ever-light-dom");
    const lightAt = html.indexOf("data-ever-light-dom");
    const tplClose = html.indexOf("</template>");
    expect(lightAt).toBeGreaterThan(tplClose); // it is AFTER the shadow template (light DOM, not shadow)
    // …and the indexable heading text appears (crawlability preserved — the text is in the light DOM).
    expect(html).toContain("Indexable Heading");
    // The heading appears in BOTH the shadow template and the light-DOM copy (rendered + indexable).
    const occurrences = html.split("Indexable Heading").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });

  it("stays INERT and never an iframe/script under shadow encapsulation (P6, NFR-001)", () => {
    const { html } = renderHtml(
      plan({ component: "Hero", props: { title: '<img src=x onerror="alert(1)">' } }, catalog),
      { styles: [".x{}"] },
      { encapsulate: "shadow" },
    );
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<script");
    // Model text is still escaped inside the shadow template (the escaping choke point is unchanged).
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img src=x");
  });

  it("is DETERMINISTIC under shadow encapsulation (golden determinism, NFR-001)", () => {
    const assets = { styles: [".hero{color:red}"], theme: { radius: "4px" } };
    const a = renderHtml(p(), assets, { encapsulate: "shadow" }).html;
    const b = renderHtml(p(), assets, { encapsulate: "shadow" }).html;
    expect(a).toBe(b);
  });

  it("preserves island hook points under shadow encapsulation (hydration still works)", () => {
    const interactive = plan(
      {
        component: "Hero",
        props: { title: "Top" },
        children: [
          {
            component: "Button",
            props: { title: "Apply" },
            interactivity: [{ kind: "event", action: "submit" }],
          },
        ],
      },
      catalog,
    );
    const { html, hydrate } = renderHtml(interactive, undefined, { encapsulate: "shadow" });
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-action="submit"');
    expect(hydrate).toHaveLength(1); // the island id is still surfaced for the hydration runtime
  });
});

// ===========================================================================
// Per-component template registry (H1) — distinct components → distinct inert HTML.
// Distinct catalog components must lower to distinct, semantically appropriate inert
// markup (a Button → <button>, a Hero → <header><h1>, a Card → <article><h3>, a List →
// <ul><li>), while every template keeps the inert contract (escaped, no iframe/script,
// island-hookable, data-ever-* identity). Unknown components keep the generic <section>.
// ===========================================================================

describe("renderHtml per-component template registry (H1)", () => {
  /** A catalog spanning the built-in template vocabulary plus an unregistered component. */
  function richCatalog(): Catalog {
    return defineCatalog({
      id: "rich.kit",
      version: "1.0.0",
      components: {
        Hero: { name: "Hero", props: titleSchema() },
        Button: { name: "Button", props: titleSchema(), interactive: true },
        Card: { name: "Card", props: titleSchema() },
        List: { name: "List", props: titleSchema() },
        Link: { name: "Link", props: titleSchema() },
        Widget: { name: "Widget", props: titleSchema() }, // unregistered → generic <section>
      },
    });
  }
  const cat = richCatalog();

  it("lowers TWO different components to DIFFERENT markup (not an identical generic <section>)", () => {
    const button = renderHtml(plan({ component: "Button", props: { title: "Apply" } }, cat)).html;
    const hero = renderHtml(plan({ component: "Hero", props: { title: "Apply" } }, cat)).html;
    // Same recognized text, but the wrapper element differs per component.
    expect(button).not.toBe(hero);
    // Button → a real inert <button type="button">; Hero → a <header> with an <h1> heading.
    expect(button).toContain("<button type=\"button\"");
    expect(hero).toContain("<header ");
    expect(hero).toContain("<h1 data-ever-text>Apply</h1>");
    // The Hero's heading shape is NOT present in the Button render (distinct lowering).
    expect(button).not.toContain("<h1");
    expect(hero).not.toContain("<button");
  });

  it("each built-in component lowers to its own semantic element", () => {
    const card = renderHtml(plan({ component: "Card", props: { title: "Role" } }, cat)).html;
    expect(card).toContain("<article ");
    expect(card).toContain("<h3 data-ever-text>Role</h3>");

    const list = renderHtml(
      plan(
        {
          component: "List",
          props: { title: "Roles" },
          children: [
            { component: "Card", props: { title: "Eng" } },
            { component: "Card", props: { title: "Design" } },
          ],
        },
        cat,
      ),
    ).html;
    // A real <ul> whose CHILDREN are wrapped as <li> items.
    expect(list).toContain("<ul ");
    expect(list).toContain("<li data-ever-item>");
    expect((list.match(/<li data-ever-item>/g) ?? []).length).toBe(2);
  });

  it("a registered component keeps the data-ever-* identity + island hook attributes on its wrapper", () => {
    const { html, hydrate } = renderHtml(
      plan(
        {
          component: "Button",
          props: { title: "Apply" },
          interactivity: [{ kind: "event", action: "submit" }],
        },
        cat,
      ),
    );
    // The <button> wrapper still carries the identity, prop, and island attributes.
    expect(html).toMatch(/<button type="button"[^>]*data-ever-component="Button"/);
    expect(html).toContain('data-ever-node="0"');
    expect(html).toContain('data-prop-title="Apply"');
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-hydrate="event"');
    expect(html).toContain('data-ever-action="submit"');
    expect(hydrate).toEqual(["0"]);
  });

  it("an UNREGISTERED component falls back to the generic <section> lowering (catalog-portable)", () => {
    const { html } = renderHtml(plan({ component: "Widget", props: { title: "X" } }, cat));
    expect(html).toContain('<section data-ever-component="Widget"');
    expect(html).toContain("<span data-ever-text>X</span>");
  });

  it("a prototype-key component name resolves to the generic template, never an Object member", () => {
    // Defensive boundary: an inherited Object key must not resolve to a prototype function and be
    // invoked as a template — it falls through to the generic <section> lowering.
    for (const evilName of ["constructor", "toString", "hasOwnProperty"]) {
      const { html } = renderHtml(
        plan({ component: evilName, props: { title: "X" } }, cat),
      );
      expect(html).toContain(`<section data-ever-component="${evilName}"`);
      expect(html).toContain("<span data-ever-text>X</span>");
    }
  });

  it("templates stay INERT + escaped: a Link template gates an active-scheme href and never executes", () => {
    const evil = renderHtml(
      plan({ component: "Link", props: { title: '<img onerror="x">', href: "javascript:alert(1)" } }, cat),
    ).html;
    expect(evil).not.toContain("<iframe");
    expect(evil).not.toContain("<script");
    // Text is escaped inside the anchor label.
    expect(evil).toContain("&lt;img");
    expect(evil).not.toContain('<img onerror');
    // The LIVE href (the one immediately on the data-ever-link anchor) is neutralized to "#"; the raw
    // active scheme survives ONLY as inert, escaped data-prop-href carriage (an attribute value the
    // browser never navigates), which is the inert contract — same as the generic lowering.
    expect(evil).toMatch(/<a data-ever-link href="#"/);
    expect(evil).toContain('data-prop-href="javascript:alert(1)"');

    // …but a safe href keeps the Link wrapper as a real live <a> pointing at the safe URL.
    const safe = renderHtml(
      plan({ component: "Link", props: { title: "Jobs", href: "/jobs" } }, cat),
    ).html;
    expect(safe).toMatch(/<a data-ever-link href="\/jobs"[^>]*data-ever-component="Link"/);
  });

  it("is deterministic per component and exposes the registry for host extension/override", () => {
    const p = plan({ component: "Card", props: { title: "X" } }, cat);
    expect(renderHtml(p).html).toBe(renderHtml(p).html);
    // The built-in registry is exposed (frozen) so hosts can extend/override without forking.
    expect(typeof DEFAULT_TEMPLATES.Button).toBe("function");
    expect(Object.isFrozen(DEFAULT_TEMPLATES)).toBe(true);

    // A caller's template overlay overrides a built-in for a single component (additive).
    const overridden = renderHtml(p, undefined, {
      templates: { Card: (c) => `<dl ${c.attrs.join(" ")}>${c.safeText ?? ""}</dl>` },
    }).html;
    expect(overridden).toContain("<dl ");
    expect(overridden).toContain('data-ever-component="Card"');
    // Other components are unaffected by the single-key overlay.
    const heroStill = renderHtml(plan({ component: "Hero", props: { title: "Y" } }, cat), undefined, {
      templates: { Card: (c) => `<dl ${c.attrs.join(" ")}></dl>` },
    }).html;
    expect(heroStill).toContain("<header ");
  });
});

describe("renderHtml structuredData (schema.org JSON-LD, 033 FR-019)", () => {
  const catalog = makeTestCatalog();
  const base = () => plan({ component: "Hero", props: { title: "Acme Careers" } }, catalog);

  it("omitting structuredData emits no ld+json script (default render unchanged)", () => {
    const { html } = renderHtml(base());
    expect(html).not.toContain("application/ld+json");
    expect(html).not.toContain("data-ever-structured-data");
  });

  it("emits exactly one inert <script type=application/ld+json> whose JSON parses to the JobPosting", () => {
    const jobPosting = {
      "@context": "https://schema.org/",
      "@type": "JobPosting",
      title: "Backend Engineer",
      hiringOrganization: { "@type": "Organization", name: "Acme" },
      jobLocation: "Berlin, DE",
      baseSalary: { "@type": "MonetaryAmount", currency: "EUR" },
    } as const;
    const { html } = renderHtml(base(), undefined, { structuredData: jobPosting });

    // Exactly one ld+json script, and it lives inside the render root.
    const scripts = html.match(/<script type="application\/ld\+json"[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(1);
    expect(html).toContain("data-ever-structured-data");
    expect(html).toContain("data-ever-root");

    // The body between the script tags parses to the EXACT object passed (values are the grounded
    // fields, never fabricated — the test passes a JobPosting and gets it back).
    const inner = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
    const parsed = JSON.parse(inner);
    expect(parsed["@type"]).toBe("JobPosting");
    expect(parsed.title).toBe("Backend Engineer");
    expect(parsed.hiringOrganization.name).toBe("Acme");
    expect(parsed.jobLocation).toBe("Berlin, DE");
  });

  it("is DETERMINISTIC for fixed input (golden-snapshot stability, NFR-001)", () => {
    const sd = { "@type": "JobPosting", title: "Design Lead" } as const;
    expect(renderHtml(base(), undefined, { structuredData: sd }).html).toBe(
      renderHtml(base(), undefined, { structuredData: sd }).html,
    );
  });

  it("a </script> (or < ) inside a grounded string value cannot break out of the element", () => {
    const evil = {
      "@type": "JobPosting",
      title: "Engineer </script><script>alert(1)</script>",
      description: "uses <b>html</b> & ampersands",
    } as const;
    const { html } = renderHtml(base(), undefined, { structuredData: evil });

    // The injected close-tag is neutralized: the ONLY ld+json open tag is the legit one, and there
    // is no executable <script>alert open tag in the output (the `<` was escaped to <).
    const opens = html.match(/<script/g) ?? [];
    expect(opens).toHaveLength(1); // only the ld+json script's own open tag
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("\\u003c/script");

    // It is still VALID, recoverable JSON-LD: the escaped form parses back to the original strings.
    const inner = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
    const parsed = JSON.parse(inner);
    expect(parsed.title).toBe("Engineer </script><script>alert(1)</script>");
    expect(parsed.description).toBe("uses <b>html</b> & ampersands");
  });

  it("an array of records serializes to a single JSON array script", () => {
    const list = [
      { "@type": "JobPosting", title: "A" },
      { "@type": "JobPosting", title: "B" },
    ] as const;
    const { html } = renderHtml(base(), undefined, { structuredData: list });
    const inner = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
    const parsed = JSON.parse(inner);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.map((p: { title: string }) => p.title)).toEqual(["A", "B"]);
  });
});

describe("escape helpers", () => {
  it("escapeHtml / escapeAttr neutralize the dangerous five", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
    expect(escapeAttr(`"`)).toBe("&quot;");
    expect(escapeHtml(null)).toBe("");
  });

  it("safeHref allows safe schemes/relative, rejects active schemes", () => {
    expect(safeHref("https://example.com")).toBe("https://example.com");
    expect(safeHref("/jobs/staff-eng")).toBe("/jobs/staff-eng");
    expect(safeHref("jobs/staff-eng")).toBe("jobs/staff-eng"); // bare relative
    expect(safeHref("mailto:a@b.com")).toBe("mailto:a@b.com");
    expect(safeHref("javascript:alert(1)")).toBe("#");
    expect(safeHref("data:text/html,<script>")).toBe("#");
    expect(safeHref("")).toBe("#");
  });
});

// ===========================================================================
// Output-mode lowering seam — [Acceptance 8]
// ===========================================================================

describe("output-mode lowering (site / app / mobile)", () => {
  const catalog = makeTestCatalog();
  const interactivePlan = plan(
    {
      component: "Button",
      props: { title: "Apply" },
      interactivity: [{ kind: "event", action: "submit" }],
    },
    catalog,
  );

  it("resolveOutputMode honors an override, else the global", () => {
    expect(resolveOutputMode("site")).toEqual({ mode: "site" });
    expect(resolveOutputMode("site", { mode: "app", subMode: "rsc" })).toEqual({
      mode: "app",
      subMode: "rsc",
    });
  });

  it("hydrationFor maps (mode, subMode) → hydration level", () => {
    expect(hydrationFor("site")).toBe("none");
    expect(hydrationFor("app")).toBe("islands");
    expect(hydrationFor("app", "rsc")).toBe("full");
    expect(hydrationFor("mobile")).toBe("none");
  });

  it("[Acceptance 8] same plan, 'site' lowering drops islands; 'app' keeps them", () => {
    const renderer = createRenderer();
    const site = renderer.lower(interactivePlan, "site");
    const app = renderer.lower(interactivePlan, "app");

    // Same HTML body (the renderer differs only by hydration level).
    expect(site.html).toBe(app.html);
    // site → zero islands; app → the one marked node.
    expect(site.hydrate).toHaveLength(0);
    expect(app.hydrate).toHaveLength(1);
    expect(renderer.supports("AnyComponent")).toBe(true);
  });

  it("site RendererPlugin emits zero islands; app-islands plugin emits IslandRefs", () => {
    const sitePlugin = createSiteRendererPlugin();
    const appPlugin = createAppIslandsRendererPlugin();
    const route = {
      url: "/careers",
      globalMode: "app" as const,
      effectiveMode: "app" as const,
    };

    // RendererPlugin.lower is declared `LowerResult | Promise<LowerResult>` (the seam permits async
    // backends); the kit's concrete site/app plugins lower synchronously, so narrow to LowerResult.
    const siteResult = sitePlugin.lower({ plan: interactivePlan, route }) as LowerResult;
    expect(siteResult.islands).toEqual([]);

    const appResult = appPlugin.lower({ plan: interactivePlan, route }) as LowerResult;
    expect(appResult.islands).toHaveLength(1);
    const island = appResult.islands![0]!;
    // The seam: every island module id still carries the `ever-island:` prefix the runtime keys on.
    expect(island.moduleId).toContain("ever-island:");
    // …but it is now a compiled-SHAPED, content-addressed id: it names the island's component +
    // stable node id and ends in a hex content digest (`ever-island:Button-0@<hex>`).
    expect(island.moduleId).toMatch(/^ever-island:Button-0@[0-9a-f]{12}$/);
    // The node id is the same stable id the inert HTML hook point exposes.
    expect(island.moduleId).toContain(`-${island.nodeId}@`);
  });

  it("registry resolves exact (mode, subMode) first, then bare mode", () => {
    const registry = createRendererRegistry();
    const sitePlugin = createSiteRendererPlugin();
    const appPlugin = createAppIslandsRendererPlugin();
    registry.register(sitePlugin);
    registry.register(appPlugin);

    expect(registry.lookup("site")).toBe(sitePlugin);
    expect(registry.lookup("app", "islands")).toBe(appPlugin);
    // Unknown subMode falls back to the bare-mode entry (none registered for "app" bare → undefined).
    expect(registry.lookup("mobile")).toBeUndefined();
  });

  it("[FR-013] the registry surfaces an author-visible MATURITY read-out per registered target", () => {
    // The default registry ships `site` (first the kit's MVP HTML) + `app:islands` (MVP). The read-out
    // is the author-facing "honest status per target" (§61) the `0 targets` listing prints — sorted,
    // read-only, one entry per registered renderer. (Maturity values track the plugins' declarations.)
    const maturity = createDefaultRendererRegistry().rendererMaturity();
    expect(maturity).toEqual([
      { mode: "app", subMode: "islands", hydration: "islands", maturity: "mvp" },
      { mode: "site", hydration: "none", maturity: "mvp" },
    ]);
    // It is read-only over an already-registered set — surfacing maturity, not changing lowering.
    expect(createDefaultRendererRegistry().rendererMaturity().map((m) => m.mode)).toEqual([
      "app",
      "site",
    ]);
  });
});

// ===========================================================================
// Output-mode RenderEngine adapter (018, FR-010) — the author `output:` mode → serve-time lowering
// target via the kit's renderer REGISTRY, with a SAFE fallback for unshipped modes (Q1). The adapter
// fills the runtime's structural `{ kitVersion, project, lower }` RenderEngine from the kit side.
// ===========================================================================

describe("createOutputModeRenderEngine (output-mode lowering over the registry)", () => {
  /** A core PlanNode tree carrying an INTERACTIVE button (so `app` has an island to hook). */
  const interactiveCoreIr = {
    type: "Page",
    props: { label: "careers" },
    children: [
      { type: "Heading", props: { title: "Roles" } },
      {
        type: "Button",
        props: { title: "Apply" },
        interactivity: [{ kind: "event", action: "submit" }],
      },
    ],
  };
  const runtimePlan = { ir: interactiveCoreIr, provenance: [], links: [] };

  /** Drain the adapter's `Projection.body` (a byte stream) to a string. */
  async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return new TextDecoder().decode(
      chunks.reduce<Uint8Array>((acc, c) => {
        const next = new Uint8Array(acc.length + c.length);
        next.set(acc);
        next.set(c, acc.length);
        return next;
      }, new Uint8Array()),
    );
  }

  function engine() {
    return createOutputModeRenderEngine({
      kitVersion: "1.0.0",
      catalogId: "ever.kit-html.default",
      catalogVersion: "1.0.0",
    });
  }

  it("structurally satisfies the runtime RenderEngine (kitVersion + project + lower)", () => {
    const e = engine();
    expect(typeof e.kitVersion).toBe("string");
    expect(typeof e.project).toBe("function");
    expect(typeof e.lower).toBe("function");
  });

  it("[FR-010] `site` ships GENUINELY static HTML (zero hydration hooks); `app` carries island hook points", async () => {
    const e = engine();
    const site = (await e.lower(runtimePlan, "human-html", "site"))!;
    const app = (await e.lower(runtimePlan, "human-html", "app", "islands"))!;

    const siteHtml = await drain(site.body);
    const appHtml = await drain(app.body);

    // Both are real kit-html (carry the grounded heading text), inert (no script/iframe).
    expect(siteHtml).toContain("Roles");
    expect(appHtml).toContain("Roles");
    expect(siteHtml).not.toContain("<iframe");
    expect(siteHtml).not.toContain("<script");
    expect(site.contentType).toContain("text/html");

    // The author's mode genuinely changes the SERVED body (the FR-010 payoff): `site` strips the
    // declarative hydration hook attributes → static HTML with ZERO islands (FR-004); `app` keeps the
    // hook point on the marked Button so the islands runtime can attach (NFR-006). Same plan, same
    // grounded content — only the hydration carriage differs.
    expect(siteHtml).not.toContain("data-ever-island");
    expect(siteHtml).not.toContain("data-ever-hydrate");
    expect(appHtml).toContain("data-ever-island");
    expect(appHtml).toContain('data-ever-action="submit"');
    // The static site body is a SUBSET of the app body (only hook attributes removed) — same content.
    expect(appHtml).toContain("Apply");
    expect(siteHtml).toContain("Apply");
  });

  it("[Q1] an UNSHIPPED mode returns undefined so the runtime falls back to the inert lowering", async () => {
    const e = engine();
    // `mobile` is a kit mode but has no renderer in the default registry → undefined (the Q1 fallback).
    expect(await e.lower(runtimePlan, "human-html", "mobile")).toBeUndefined();
    // A non-kit mode string is likewise declined.
    expect(await e.lower(runtimePlan, "human-html", "totally-unknown")).toBeUndefined();
    // `project` (the floor) always lowers regardless of mode — the runtime's safe fallback target.
    const fallback = e.project(runtimePlan, "human-html");
    expect(await drain(fallback.body)).toContain("Roles");
  });

  it("agent surfaces are mode-agnostic — `lower` returns the machine projection of the SAME plan", async () => {
    const e = engine();
    const json = (await e.lower(runtimePlan, "agent-json", "app"))!;
    expect(json.contentType).toContain("application/json");
    const parsed = JSON.parse(await drain(json.body));
    expect(parsed.catalogId).toBe("ever.kit-html.default");
  });

  it("lowerWithRegistry resolves the renderer and returns its LowerResult (or undefined when unshipped)", async () => {
    const registry = createDefaultRendererRegistry();
    const uiPlan = {
      root: { component: "Button", props: { title: "X" }, interactivity: [{ kind: "event" as const, action: "submit" }] },
      catalogId: "k",
      catalogVersion: "1",
    };
    // The built-in site/app renderers are SYNC, but the contract is sync|async — await is safe for both.
    const site = await lowerWithRegistry(registry, uiPlan, "site");
    expect(site?.islands).toEqual([]); // site → zero islands
    const app = await lowerWithRegistry(registry, uiPlan, "app", "islands");
    expect(app?.islands).toHaveLength(1); // app → the one marked node
    // No mobile renderer registered → undefined (the unshipped-target signal the runtime falls back on).
    expect(lowerWithRegistry(registry, uiPlan, "mobile")).toBeUndefined();
  });

  it("is deterministic: the same plan + mode lowers to byte-identical HTML (NFR-001)", async () => {
    const e = engine();
    const a = await drain((await e.lower(runtimePlan, "human-html", "app", "islands"))!.body);
    const b = await drain((await e.lower(runtimePlan, "human-html", "app", "islands"))!.body);
    expect(a).toBe(b);
  });
});

// ===========================================================================
// Island moduleId — compiled-SHAPED, content-addressed synthetic id (§9.3/§61)
// The real id comes from the server-side Oxc compile of the island effect; until that lands the
// kit synthesizes an id of the SAME shape from the effect's defining inputs. These tests pin the
// REAL properties a compiled id must have: deterministic, distinct per island, content-addressed
// (cache-busts when the effect or catalog version changes), and prefix-stable for the runtime seam.
// ===========================================================================

describe("synthesizeIslandModuleId (compiled-shaped island module id)", () => {
  const catalog = makeTestCatalog();
  const interactive = (action = "submit") => ({
    component: "Button",
    props: { title: "Apply" },
    interactivity: [{ kind: "event" as const, action }],
  });

  it("is a content-addressed id: ever-island:<Component>-<nodeId>@<hex digest>", () => {
    const p = plan(interactive(), catalog);
    const id = synthesizeIslandModuleId(p, "0");
    expect(id.startsWith(ISLAND_MODULE_PREFIX)).toBe(true);
    expect(id).toMatch(/^ever-island:Button-0@[0-9a-f]{12}$/);
  });

  it("is DETERMINISTIC for a fixed plan + node (golden-snapshot determinism, NFR-001)", () => {
    const p = plan(interactive(), catalog);
    expect(synthesizeIslandModuleId(p, "0")).toBe(synthesizeIslandModuleId(p, "0"));
  });

  it("is DISTINCT per island even for two same-component nodes (no collision)", () => {
    // Two Buttons under a Hero: node ids "0-0" and "0-1". Same component, different islands.
    const p = plan(
      {
        component: "Hero",
        props: { title: "Top" },
        children: [interactive("submit"), interactive("submit")],
      },
      catalog,
    );
    const a = synthesizeIslandModuleId(p, "0-0");
    const b = synthesizeIslandModuleId(p, "0-1");
    expect(a).not.toBe(b);
    // Each names its own node id.
    expect(a).toContain("Button-0-0@");
    expect(b).toContain("Button-0-1@");
  });

  it("CACHE-BUSTS: the digest changes when the catalog VERSION changes (recompile signal)", () => {
    const v1 = plan(interactive(), catalog);
    const v2: UIPlan = { ...v1, catalogVersion: "9.9.9" };
    const idV1 = synthesizeIslandModuleId(v1, "0");
    const idV2 = synthesizeIslandModuleId(v2, "0");
    // Same component + node, different catalog version → different content digest.
    expect(idV1).not.toBe(idV2);
    // The human-readable head is identical; only the @digest tail differs.
    expect(idV1.split("@")[0]).toBe(idV2.split("@")[0]);
    expect(idV1.split("@")[1]).not.toBe(idV2.split("@")[1]);
  });

  it("is EFFECT-SENSITIVE: a different interactivity action yields a different digest", () => {
    const submit = plan(interactive("submit"), catalog);
    const cancel = plan(interactive("cancel"), catalog);
    expect(synthesizeIslandModuleId(submit, "0")).not.toBe(synthesizeIslandModuleId(cancel, "0"));
  });

  it("resolves an unknown/foreign node id defensively (never throws)", () => {
    const p = plan(interactive(), catalog);
    // A path that does not resolve to a node still yields a well-formed id with the Unknown component.
    const id = synthesizeIslandModuleId(p, "0-7-3");
    expect(id).toMatch(/^ever-island:Unknown-0-7-3@[0-9a-f]{12}$/);
  });

  it("the app-islands plugin uses this exact id for each hydrated node", () => {
    const p = plan(
      {
        component: "Hero",
        props: { title: "Top" },
        children: [interactive("submit"), { component: "Hero", props: { title: "static" } }],
      },
      catalog,
    );
    const result = createAppIslandsRendererPlugin().lower({
      plan: p,
      route: { url: "/x", globalMode: "app", effectiveMode: "app" },
    }) as LowerResult;
    // Only the marked Button hydrates; its moduleId equals the standalone synthesis for that node.
    expect(result.islands).toHaveLength(1);
    const ref = result.islands![0]!;
    expect(ref.moduleId).toBe(synthesizeIslandModuleId(p, ref.nodeId));
  });
});

// ===========================================================================
// kitVersion (cache key) — NFR-006 / R6
// ===========================================================================

describe("kitVersion (cache key)", () => {
  it("[R6] hash changes when catalog version OR assets change, stable otherwise", () => {
    const base = kitVersion("1.0.0");
    expect(kitVersion("1.0.0").hash).toBe(base.hash); // stable
    expect(kitVersion("1.0.1").hash).not.toBe(base.hash); // catalog version change
    expect(kitVersion("1.0.0", { styles: [".a{}"] }).hash).not.toBe(base.hash); // asset change
    expect(base.catalogVersion).toBe("1.0.0");
  });
});

// ===========================================================================
// from-core bridge (fake Output) — adapts the abstract core plan to the kit IR
// ===========================================================================

describe("from-core bridge", () => {
  it("lifts a fake core Output into a kit UIPlan", () => {
    // Fake the upstream AgentProvider result: a branded core Output carrying a PlanNode tree.
    const fakeOutput = makeOutput({
      plan: {
        type: "Hero",
        props: { title: "From Core" },
        children: [{ type: "Button", props: { title: "Apply" } }],
      },
      schema: titleSchema(),
    });

    const uiPlan = planFromCore(fakeOutput, {
      catalogId: "test.kit",
      catalogVersion: "2.1.0",
    });

    expect(uiPlan.catalogId).toBe("test.kit");
    expect(uiPlan.root.component).toBe("Hero"); // PlanNode.type → UINode.component
    expect(uiPlan.root.props.title).toBe("From Core");
    expect(uiPlan.root.children?.[0]!.component).toBe("Button");
  });

  it("nodeFromCore coerces non-object props to an empty record", () => {
    const node = nodeFromCore({ type: "Hero", props: "not-an-object" });
    expect(node.props).toEqual({});
  });

  it("carries interactivity/bindings/_partial through the bridge so islands survive (Tier-2 #13)", () => {
    // A core PlanNode the model emitted INTO the kit shape: the abstract core type only declares
    // type/props/children, but the richer kit marks ride along structurally on the same node.
    const node = nodeFromCore({
      type: "Button",
      props: { label: "Apply" },
      interactivity: [{ kind: "event", action: "submit" }],
      bindings: [{ prop: "label", source: "content/jobs/staff-eng.md#title" }],
      _partial: true,
    } as never);

    expect(node.interactivity).toEqual([{ kind: "event", action: "submit" }]);
    expect(node.bindings).toEqual([
      { prop: "label", source: "content/jobs/staff-eng.md#title" },
    ]);
    expect(node._partial).toBe(true);
    // hasInteractivity is what drives hydration — it must now see the bridged mark.
    expect(hasInteractivity(node)).toBe(true);
  });

  it("an interactive core Output bridges to a UIPlan that renders island HOOK POINTS", () => {
    // The documented path: AgentProvider emits a branded core Output; the bridge lifts it; the
    // default renderer lowers it. Before the fix the interactivity mark was dropped here, so the
    // islands path was unreachable for any plan coming through the core bridge.
    const fakeOutput = makeOutput({
      plan: {
        type: "Hero",
        props: { title: "Careers" },
        children: [
          {
            type: "Button",
            props: { label: "Apply" },
            interactivity: [{ kind: "event", action: "submit" }],
          },
        ],
      } as never,
      schema: titleSchema(),
    });

    const uiPlan = planFromCore(fakeOutput, {
      catalogId: "test.kit",
      catalogVersion: "2.1.0",
    });

    // The bridged plan is recognized as needing hydration...
    expect(planNeedsHydration(uiPlan)).toBe(true);

    // ...and rendering it emits a REAL island hook point (inert, never an iframe) for the marked
    // node, plus the action and the kind, with exactly one node queued for hydration.
    const { html, hydrate } = renderHtml(uiPlan);
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-hydrate="event"');
    expect(html).toContain('data-ever-action="submit"');
    expect(html).not.toContain("<iframe");
    expect(hydrate).toHaveLength(1);
  });
});

// ===========================================================================
// Render engine + core adapter
// ===========================================================================

describe("createRenderEngine + asCoreRenderEngine", () => {
  const catalog = makeTestCatalog();

  it("KitRenderEngine binds the catalog and exposes validate/project", () => {
    const engine = createRenderEngine(catalog);
    expect(engine.token).toBe("RenderEngineRef");
    expect(engine.catalog).toBe(catalog);

    const p = plan({ component: "Hero", props: { title: "Hi" } }, catalog);
    expect(engine.validate(p).ok).toBe(true);
    expect(engine.project(p, "agent-json").audience).toBe("agent-json");
  });

  it("[Acceptance 7] core adapter repairs an invalid plan before projecting (never broken)", () => {
    const coreEngine = asCoreRenderEngine(catalog);
    // An off-catalog root would be invalid; the adapter must repair/fallback, not throw.
    const out = coreEngine.render!(
      plan({ component: "Ghost", props: {} }, catalog),
      { audience: "agent-json" },
    ) as { audience: string; body: string };
    expect(out.audience).toBe("agent-json");
    // Body parses and its root is an on-catalog (safe-template) component.
    const parsed = JSON.parse(out.body);
    expect(catalog.components[parsed.root.component]).toBeDefined();
  });

  it("core adapter defaults to human-html when no audience is given", () => {
    const coreEngine = asCoreRenderEngine(catalog);
    const out = coreEngine.render!(
      plan({ component: "Hero", props: { title: "Hi" } }, catalog),
    ) as { audience: string };
    expect(out.audience).toBe("human-html");
  });
});

// ===========================================================================
// Policy gate (016) — profiles, static analysis, SRI, the total gate
// ===========================================================================

describe("policy profiles + static analysis", () => {
  it("[Acceptance 7-policy] profiles are monotone (no violations)", () => {
    expect(assertMonotone()).toEqual([]);
  });

  it("resolveProfile defaults to the safest (strict) for an unknown name", () => {
    expect(resolveProfile("strict")).toBe(STRICT);
    expect(resolveProfile("balanced")).toBe(BALANCED);
    expect(resolveProfile("nonexistent")).toBe(STRICT);
  });

  it("analyze flags a banned construct (eval) under strict", () => {
    const finding = analyze(
      { source: "const x = eval('1+1');", origin: "tier-3" } as GeneratedCode,
      STRICT.banned,
      STRICT.modules,
      STRICT.network,
      STRICT.budget,
    );
    expect(finding?.reason).toBe("banned-pattern");
    expect(finding?.ruleId).toBe("eval");
  });

  it("analyze rejects a non-allowlisted import but accepts an allowlisted one", () => {
    const disallowed = analyze(
      { source: "import x from 'lodash';", origin: "tier-3" } as GeneratedCode,
      BALANCED.banned,
      BALANCED.modules,
      BALANCED.network,
      BALANCED.budget,
    );
    expect(disallowed?.reason).toBe("module-not-allowed");

    // solid-js IS in the balanced allowlist (and a subpath resolves to its root).
    const allowed = analyze(
      { source: "import { render } from 'solid-js/web';", origin: "tier-3" } as GeneratedCode,
      BALANCED.banned,
      BALANCED.modules,
      BALANCED.network,
      BALANCED.budget,
    );
    expect(allowed).toBeUndefined();
  });

  it("analyze rejects a non-allowlisted network host", () => {
    const finding = analyze(
      { source: 'const r = "https://evil.example.com/x";', origin: "tier-3" } as GeneratedCode,
      TRUSTED.banned,
      TRUSTED.modules,
      TRUSTED.network,
      TRUSTED.budget,
    );
    expect(finding?.reason).toBe("network-not-allowed");
  });

  it("analyze enforces the import budget (strict allows 0 imports)", () => {
    const finding = analyze(
      { source: "import a from 'solid-js';", origin: "tier-3" } as GeneratedCode,
      // Use trusted's banned/network but strict's zero budget to isolate the budget check;
      // solid-js is allowlisted under trusted so it isn't a module rejection.
      TRUSTED.banned,
      TRUSTED.modules,
      TRUSTED.network,
      STRICT.budget,
    );
    expect(finding?.reason).toBe("budget-exceeded");
    expect(finding?.ruleId).toBe("maxImports");
  });
});

describe("SRI (resolve-then-freeze)", () => {
  it("computeSri is stable and verifyDep round-trips; tamper ⇒ mismatch", () => {
    const sri = computeSri("hello-world");
    expect(sri).toMatch(/^sha384-/);
    expect(computeSri("hello-world")).toBe(sri);

    const manifest = buildManifest(
      [{ name: "solid-js", version: "1.8.0", content: "hello-world" }],
      () => new Date("2026-01-01T00:00:00.000Z"),
    );
    const dep = manifest.deps[0]!;
    expect(verifyDep(dep, "hello-world")).toBe(true);
    expect(verifyDep(dep, "tampered")).toBe(false);
    expect(manifest.generatedAt).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("createPolicyGate (total gate)", () => {
  const ctx: GateContext = {
    routeId: "/careers",
    clientId: "client-1",
    spend: { clientOverCap: false, routeOverCap: false },
  };
  const fixedNow = () => new Date("2026-01-01T00:00:00.000Z");

  it("PASSES clean inert code and pins NO novel deps by default", async () => {
    const gate = createPolicyGate({ now: fixedNow });
    const result = await gate.gate(
      genCode("export const x = 1;", "kit-escape-hatch"),
      BALANCED,
      ctx,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.deps).toEqual([]);
      expect(result.manifest.generatedAt).toBe("2026-01-01T00:00:00.000Z");
    }
  });

  it("REJECTS banned code and emits a policy-reject event (no manifest ⇒ no compile)", async () => {
    const onEvent = vi.fn();
    const gate = createPolicyGate({ onEvent, now: fixedNow });
    const result = await gate.gate(
      genCode("eval('boom')", "tier-3"),
      STRICT,
      ctx,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("banned-pattern");
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "policy-reject", reason: "banned-pattern" }),
    );
  });

  it("REJECTS on a spend cap breach BEFORE any static work (denial-of-wallet backstop)", async () => {
    const onEvent = vi.fn();
    const gate = createPolicyGate({ onEvent, now: fixedNow });
    const result = await gate.gate(
      // Code is clean, but the client is over its cap.
      genCode("export const x = 1;", "tier-3"),
      STRICT,
      { ...ctx, spend: { clientOverCap: true, routeOverCap: false } },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("spend-cap-exceeded");
      expect(result.ruleId).toBe("perClientCap");
    }
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "budget-cap-breach" }),
    );
  });

  it("pins resolved deps via an injected resolveDeps stub (no real registry/network)", async () => {
    const resolveDeps = vi.fn().mockResolvedValue([
      { name: "solid-js", version: "1.8.0", content: "console.log(1)" },
    ]);
    const gate = createPolicyGate({ resolveDeps, now: fixedNow });
    const result = await gate.gate(
      genCode("import x from 'solid-js';", "tier-3"),
      TRUSTED,
      ctx,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.deps).toHaveLength(1);
      expect(result.manifest.deps[0]!.name).toBe("solid-js");
      expect(result.manifest.deps[0]!.integrity).toMatch(/^sha384-/);
    }
    expect(resolveDeps).toHaveBeenCalledOnce();
  });
});

// ===========================================================================
// Plugin entry wiring
// ===========================================================================

describe("createKitHtmlPlugin", () => {
  it("provides a RenderEngineRef impl and registers a render-kit contribution", () => {
    const registered: { name?: string }[] = [];
    // Fake Registrar: capture what the plugin adds to the RenderKitPoint.
    const fakeRegistrar = {
      get: vi.fn().mockReturnValue({
        add: (c: { name?: string }) => registered.push(c),
      }),
    };

    const built = createKitHtmlPlugin();
    expect(built.name).toBe("@ever-zero/kit-html");
    expect(built.provides).toHaveLength(1);
    expect(typeof built.provides![0]!.impl).toBe("object");

    built.register!(fakeRegistrar as never);
    expect(fakeRegistrar.get).toHaveBeenCalledOnce();
    expect(registered).toEqual([{ name: "kit-html" }]);
  });

  it("binds a host-supplied catalog into the engine impl", () => {
    const custom = defineCatalog({
      id: "custom.kit",
      version: "9.9.9",
      components: { Banner: { name: "Banner", props: z.object({ text: z.string() }) as never } },
    });
    const built = createKitHtmlPlugin({ catalog: custom });
    const engine = built.provides![0]!.impl as {
      render: (ir: unknown, opts?: unknown) => { body: string };
    };
    const out = engine.render(
      { root: { component: "Banner", props: { text: "Hi" } }, catalogId: "custom.kit", catalogVersion: "9.9.9" },
      { audience: "agent-json" },
    );
    expect(JSON.parse(out.body).catalogId).toBe("custom.kit");
  });

  it("the default plugin instance is a valid EverPlugin", () => {
    expect(kitHtmlPlugin.name).toBe("@ever-zero/kit-html");
    expect(kitHtmlPlugin.provides).toBeDefined();
  });
});

// ===========================================================================
// Placement axis (026-client-execution-tier) — the policy gate decides PLACEMENT
// ===========================================================================

describe("placement decider (026)", () => {
  // A gate-cleared value — the ONLY input the decider accepts (FR-002, NFR-002).
  const cleared: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00.000Z", deps: [] } };
  const fullCaps: ClientRuntimeCapabilities = {
    worker: true, webgpu: true, webllm: true, promptApi: true, trustedTypesEnforced: true,
  };
  const noRuntime: ClientRuntimeCapabilities = {
    worker: false, webgpu: false, webllm: false, promptApi: false, trustedTypesEnforced: false,
  };
  const req = (placement: PlacementRequest["optIn"]["placement"], extra?: Partial<PlacementRequest>): PlacementRequest => ({
    routeId: "/careers", clientId: "c1", optIn: { placement, profile: "strict" }, ...extra,
  });
  // An opted-in profile (a route opt-in raises clientExecution above the default-deny).
  const allowWorker: PlacementProfile = { ...STRICT_PLACEMENT, clientExecution: "allow-worker", allowedExecutionProfiles: ["standard", "sandbox-worker"] };
  const allowQuickjs: PlacementProfile = { ...STRICT_PLACEMENT, clientExecution: "allow-worker-quickjs", allowedExecutionProfiles: ["standard", "sandbox-worker"] };

  it("[Acceptance 1/6] default/deny profile → server-edge (generated code never reaches the client)", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, STRICT_PLACEMENT, fullCaps, req("auto"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("default-server");
    expect(out.boundary).toBeUndefined();
    expect(out.cleared).toBe(cleared);
  });

  it("[Acceptance 2] a heavy server job → server-sandbox (Firecracker microVM)", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, STRICT_PLACEMENT, fullCaps, req("auto", { job: "data-transform" }));
    expect(out.placement).toBe("server-sandbox");
    expect(out.reason).toBe("heavy-server-run");
  });

  it("[Acceptance 3] opted-in allow-worker + runtime detected → client / worker", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowWorker, fullCaps, req("client"));
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
    expect(out.reason).toBe("client-eligible");
  });

  it("[Acceptance 5] allow-worker-quickjs + untrusted code → client / worker-quickjs", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowQuickjs, fullCaps, req("client"));
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker-quickjs");
  });

  it("[Acceptance 4/12] no runtime detected → server-edge + a PlacementEvent", () => {
    const events: { reason: string; resolvedTo: string }[] = [];
    const d = createPlacementDecider({ onEvent: (e) => events.push(e) });
    const out = d.decide(cleared, allowWorker, noRuntime, req("client"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("no-runtime-detected");
    expect(events[0]!.resolvedTo).toBe("server-edge");
  });

  it("[Acceptance 7] required exec-profile not allowlisted → server-edge", () => {
    const d = createPlacementDecider();
    const onlyStandard: PlacementProfile = { ...allowQuickjs, allowedExecutionProfiles: ["standard"] };
    const out = d.decide(cleared, onlyStandard, fullCaps, req("client", { requiredExecutionProfile: "sandbox-shadowrealm" }));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("profile-not-allowlisted");
  });

  it("[FR-015] ladder never downgrades: quickjs required but WASM unavailable → server-edge, never worker", () => {
    const d = createPlacementDecider();
    const noWasm: ClientRuntimeCapabilities = { ...fullCaps, wasm: false };
    const out = d.decide(cleared, allowQuickjs, noWasm, req("client"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("capability-unavailable");
    // NEVER a plain Worker (no isolation downgrade).
    expect(out.boundary).not.toBe("worker");
  });

  it("[FR-010/017] built-in profiles default-deny client exec; the placement floor is shared+true", () => {
    expect(assertPlacementInvariants()).toEqual([]);
    expect(STRICT_PLACEMENT.clientExecution).toBe("deny");
    expect(resolvePlacementProfile("nonexistent")).toBe(STRICT_PLACEMENT);
    expect(PLACEMENT_FLOOR.noIframeEver).toBe(true);
    expect(PLACEMENT_FLOOR.gateBeforeExecution).toBe(true);
  });
});

// ===========================================================================
// SandboxProvider seam — NFR-005 RESOLVED: OSS node:vm default + expanded contract
// (OSS-only-defaults rule). The kit's ServerSandbox seam now defaults
// to the OSS `node:vm` backend; `vercel-sandbox` (commercial) is OPT-IN ONLY.
// ===========================================================================

describe("SandboxProvider seam (NFR-005 RESOLVED) — OSS node:vm default, vercel opt-in only", () => {
  const cleared: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00.000Z", deps: [] } };

  it("the kit's DEFAULT server-sandbox backend is the OSS `node:vm`, NOT the commercial `vercel-sandbox`", () => {
    // The prior marker hard-coded `backend: "vercel-sandbox"` as the default — now resolved to the OSS
    // Node built-in per the OSS-only-defaults rule. The default constant must be node:vm, never vercel.
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).not.toBe("vercel-sandbox");
  });

  it("the kit's ServerSandbox backend field is the OPEN union (node:vm default; vercel a legal opt-in)", () => {
    // A node:vm-backed sandbox is the default; a vercel-sandbox-backed one is a legal OPT-IN implementer
    // (the public API was widened, not broken — the seam still admits the commercial backend by name).
    const ossDefault: ServerSandboxBackend = DEFAULT_SERVER_SANDBOX_BACKEND;
    const commercialOptIn: ServerSandboxBackend = "vercel-sandbox";
    expect(ossDefault).toBe("node:vm");
    expect(commercialOptIn).toBe("vercel-sandbox");
  });

  it("a DEFAULT SandboxProvider yields an OSS node:vm ServerSandbox (the SandboxProvider seam)", async () => {
    // The kit-html seam is interface-only (the concrete OSS impl lives in @ever-zero/core); here we model the
    // default provider the runtime wires — its backend is the OSS node:vm default, never the commercial one.
    const provider: SandboxProvider = {
      backend: DEFAULT_SERVER_SANDBOX_BACKEND,
      create(defaultLimits?: SandboxLimits): ServerSandbox {
        return {
          backend: DEFAULT_SERVER_SANDBOX_BACKEND,
          ...(defaultLimits ? { limits: defaultLimits } : {}),
          async run(): Promise<ServerSandboxResult> {
            return { ok: true, terminated: false };
          },
        };
      },
    };
    expect(provider.backend).toBe("node:vm");
    const sandbox = provider.create({ timeoutMs: 1000 });
    expect(sandbox.backend).toBe("node:vm");
    expect(sandbox.limits).toEqual({ timeoutMs: 1000 });
    const out = await sandbox.run(cleared, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(out.ok).toBe(true);
  });

  it("the expanded contract carries OPTIONAL limits + setup/teardown; a run can take per-run limits", async () => {
    const calls: string[] = [];
    const seenLimits: SandboxLimits[] = [];
    const sandbox: ServerSandbox = {
      backend: "node:vm",
      limits: { memoryMb: 128, timeoutMs: 2000, maxOutputBytes: 1024 },
      async run(_c: GatePass, opts): Promise<ServerSandboxResult> {
        if (opts.limits) seenLimits.push(opts.limits);
        calls.push("run");
        return { ok: true, terminated: false };
      },
      async setup() {
        calls.push("setup");
      },
      async teardown() {
        calls.push("teardown");
      },
    };
    await sandbox.setup?.();
    await sandbox.run(cleared, { egressAllow: ["api.allowed.test" as Host], hardTimeoutMs: 2000, limits: { cpuMs: 500 } });
    await sandbox.teardown?.();
    expect(calls).toEqual(["setup", "run", "teardown"]);
    expect(seenLimits).toEqual([{ cpuMs: 500 }]);
    expect(sandbox.limits?.maxOutputBytes).toBe(1024);
  });

  it("BACK-COMPAT: a minimal ServerSandbox with NO limits/setup/teardown still satisfies the kit's type", async () => {
    // The pre-expansion shape verbatim (the additions are all optional) — proves the contract change is
    // backward-compatible: an existing implementer with only { backend, run } stays structurally valid.
    const minimal: ServerSandbox = {
      backend: "node:vm",
      async run(_c: GatePass, opts: { egressAllow: readonly Host[]; hardTimeoutMs: number }): Promise<ServerSandboxResult> {
        expect(opts.hardTimeoutMs).toBeGreaterThan(0);
        return { ok: true, terminated: false };
      },
    };
    expect(minimal.limits).toBeUndefined();
    expect(minimal.setup).toBeUndefined();
    expect(minimal.teardown).toBeUndefined();
    const r = await minimal.run(cleared, { egressAllow: [], hardTimeoutMs: 500 });
    expect(r.ok).toBe(true);
    expect(r.terminated).toBe(false);
  });
});

// ===========================================================================
// MCP-Apps projection (025-mcp-apps-projection) — IR → ui:// lowering hook
// ===========================================================================

describe("projectMcpApp (025)", () => {
  const catalog = makeTestCatalog();
  const base: McpAppsProjectionInput = {
    plan: plan({ component: "Hero", props: { title: "Careers" } }, catalog),
    grounding: {
      sources: { connect: ["https://api.acme.test"], resource: ["https://img.acme.test/logo.png"], frame: [], baseUri: [] },
      declaredPermissions: [],
      dataVersion: "v3",
      intent: "careers",
    },
    seed: "seed-1",
  };

  it("[Acceptance 1] emits a ui:// resource with the exact mcp-app mime, from the SAME plan", () => {
    const res = projectMcpApp(base);
    expect(res.uri.startsWith("ui://")).toBe(true);
    expect(res.mimeType).toBe(MCP_APP_MIME);
    expect(res.mimeType).toBe("text/html;profile=mcp-app");
    expect(res.text).toContain("Careers");
    // No iframe in the Ever Zero-emitted bundle (the FOREIGN host frames it, FR-015/NFR-001).
    expect(res.text).not.toContain("<iframe");
  });

  it("[Acceptance 2/3] _meta.ui.csp is derived from grounded origins; permissions empty unless declared", () => {
    const res = projectMcpApp(base);
    expect(res._meta.ui.csp.connectDomains).toEqual(["https://api.acme.test"]);
    expect(res._meta.ui.csp.resourceDomains).toEqual(["https://img.acme.test"]);
    expect(res._meta.ui.csp.frameDomains).toEqual([]);
    expect(res._meta.ui.permissions).toEqual([]);
    // CSP is never widened to `*` (NFR-003).
    expect(JSON.stringify(res._meta.ui.csp)).not.toContain("*");
  });

  it("[NFR-003] fails CLOSED on an unresolvable grounded origin (never a permissive CSP)", () => {
    expect(() =>
      deriveCsp({ ...base.grounding, sources: { connect: ["*"], resource: [], frame: [], baseUri: [] } }),
    ).toThrow(CspDerivationError);
  });

  it("[Acceptance 11/FR-012] deterministic bundle for a fixed (intent, data-version, kit, seed)", () => {
    expect(projectMcpApp(base).text).toBe(projectMcpApp(base).text);
    expect(projectMcpApp(base).uri).toBe(projectMcpApp(base).uri);
  });

  it("[Acceptance 4/5/FR-008] visibility policy: read=model+app(no approval); mutate=app+approval; modelOnly not app-callable", () => {
    expect(decideVisibility({ mutates: false })).toEqual({ visibility: ["model", "app"], requiresHostApproval: false });
    expect(decideVisibility({ mutates: true })).toEqual({ visibility: ["model", "app"], requiresHostApproval: true });
    expect(decideVisibility({ mutates: false, modelOnly: true })).toEqual({ visibility: ["model"], requiresHostApproval: false });
  });

  it("[FR-007] wireTools uses the current resourceUri form (never _meta['ui/resourceUri'])", () => {
    const res = projectMcpApp(base);
    const wiring = wireTools(res, [{ name: "list_jobs", nature: { mutates: false } }]);
    expect(wiring[0]!.resourceUri).toBe(res.uri);
    expect(wiring[0]!.visibility).toEqual(["model", "app"]);
  });
});

// ===========================================================================
// Self-healing codegen loop (029-self-healing-codegen) — render-side heal hook
// ===========================================================================

describe("createHealController (029)", () => {
  const intent = { id: "tier3-careers" };
  const ctx: HealContext = {
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "s1",
    routeId: "/careers",
    baseModel: { id: "m", version: "1" },
  };
  const artifact: HealedArtifact = { compiledJs: "export const x=1;", healed: false, attempts: 1 };
  const transpileErr: CompileError = { stage: "transpile", message: "Unexpected token", location: { line: 2, column: 5 } };

  function deps(over: Partial<HealControllerDeps>): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: { load: async () => ({ ok: true, artifact }) },
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      ...over,
    };
  }

  it("[Edge: first pass] attempt 1 passes → first-pass, no retry, artifact cached", async () => {
    const put = vi.fn(async () => {});
    const ctrl = createHealController(deps({ cache: { put } }));
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("first-pass");
    if (out.kind === "first-pass") expect(out.attempts).toBe(1);
    expect(put).toHaveBeenCalledOnce();
  });

  it("[Acceptance 1/2/3] re-prompts with the EXACT error and heals on a later attempt", async () => {
    let calls = 0;
    const fedBack: (CompileError | undefined)[] = [];
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async (_i, _p, fb) => { fedBack.push(fb); return "src"; } },
        transpile: { transpile: async () => (++calls < 2 ? { ok: false, error: transpileErr } : { ok: true, js: "ok" }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind === "healed") expect(out.attempts).toBe(2);
    // The first attempt has no feedback; the retry is fed the EXACT prior error (FR-002) — every
    // original field is preserved (subset match), now ADDITIVELY carrying the full re-prompt detail
    // (Clarification #3), so a strict toEqual is replaced by toMatchObject + an explicit reprompt check.
    expect(fedBack[0]).toBeUndefined();
    expect(fedBack[1]).toMatchObject(transpileErr);
    expect(fedBack[1]!.reprompt?.detail).toContain("message: Unexpected token");
  });

  it("[Acceptance 6/FR-007] exhausts the attempt budget → safe Tier-2 fallback, never broken code", async () => {
    const ctrl = createHealController(deps({ transpile: { transpile: async () => ({ ok: false, error: transpileErr }) } }));
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") {
      expect(out.fallback.kind).toBe("tier-2-template");
      expect(out.fallback.reason).toBe("attempts-exhausted");
    }
  });

  it("[Acceptance 7/FR-008] stops early + falls back when the next attempt would exceed the §25 budget", async () => {
    const budgetCtx: HealContext = { ...ctx, budget: { ...ctx.budget, requestBudget: { wouldExceed: () => true, remainingMs: () => 0, remainingCost: () => 0 } } };
    const ctrl = createHealController(deps({}));
    const out = await ctrl.heal(intent, budgetCtx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.reason).toBe("budget-exhausted");
  });

  it("[FR-015] escalation is deterministic in structure; model bump off by default", () => {
    expect(paramsForAttempt(1, ctx).temperature).toBeCloseTo(0.2);
    expect(paramsForAttempt(2, ctx).temperature).toBeCloseTo(0.3);
    expect(paramsForAttempt(3, ctx).temperature).toBeCloseTo(0.4);
    // No model bump on the final attempt by default (preserves the §25 reproducibility key).
    expect(paramsForAttempt(3, ctx).model).toBe(ctx.baseModel);
  });

  it("isRepromptable accepts a specific message, rejects an empty one", () => {
    expect(isRepromptable(transpileErr)).toBe(true);
    expect(isRepromptable({ stage: "validate", message: "  " })).toBe(false);
  });
});

// ===========================================================================
// Heal exhaustion RENDERS safe markup (gap #3) — the REAL kit fallback seam.
// Before: FallbackSeam.select returned only a {kind,reason} DESCRIPTOR, so the kit's
// "falls back to a safe template, never broken code" promise was unkept in-package —
// nothing rendered safeTemplate. createKitFallbackSeam(catalog) wires select → safeTemplate/
// repairOrFallback → renderHtml so exhaustion yields REAL inert safe markup, not a stub.
// ===========================================================================

describe("createKitFallbackSeam — heal exhaustion renders real safe markup (gap #3)", () => {
  const intent = { id: "tier3-careers" };
  const ctx: HealContext = {
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "s1",
    routeId: "/careers",
    baseModel: { id: "m", version: "1" },
  };
  const artifact: HealedArtifact = { compiledJs: "export const x=1;", healed: false, attempts: 1 };
  const cat = defaultCatalog;
  // A transpile that ALWAYS fails — drives the loop to exhaustion so the fallback seam runs.
  const alwaysFail = { transpile: async () => ({ ok: false as const, error: { stage: "transpile" as const, message: "boom" } }) };

  function depsWith(fallback: HealControllerDeps["fallback"]): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: alwaysFail,
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: { load: async () => ({ ok: true, artifact }) },
      cache: { put: async () => {} },
      fallback,
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    };
  }

  it("select() returns RENDERED inert safe HTML (not just a {kind,reason} descriptor)", async () => {
    const seam = createKitFallbackSeam(cat);
    const fb = await seam.select(intent, "attempts-exhausted");
    // The descriptor fields are still present (additive)...
    expect(fb.kind).toBe("tier-2-template");
    expect(fb.reason).toBe("attempts-exhausted");
    // ...but now it ALSO carries real rendered markup from the kit's own safeTemplate.
    expect(typeof fb.html).toBe("string");
    expect(fb.html!.length).toBeGreaterThan(0);
    expect(fb.html).toContain("data-ever-root");
    expect(fb.html).toContain("data-ever-component=");
    // Inert + never an iframe — the never-broken render contract.
    expect(fb.html).not.toContain("<iframe");
    expect(fb.html).not.toContain("<script");
    // The safe plan is valid-by-construction: its root is an on-catalog component.
    expect(fb.plan).toBeDefined();
    expect(cat.components[fb.plan!.root.component]).toBeDefined();
    expect(fb.templateId).toBe(fb.plan!.root.component);
  });

  it("a heal loop wired with the REAL kit fallback yields rendered safe markup on exhaustion", async () => {
    const ctrl = createHealController(depsWith(createKitFallbackSeam(cat)));
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") {
      // The promise is now KEPT in-package: exhaustion produced rendered safe HTML, not a descriptor.
      expect(out.fallback.html).toBeDefined();
      expect(out.fallback.html).toContain("data-ever-root");
      expect(out.fallback.html).not.toContain("<iframe");
      expect(out.fallback.html).not.toContain("<script");
      expect(out.fallback.reason).toBe("attempts-exhausted");
    }
  });

  it("renders repairOrFallback of a resolvable last-known plan (degrade, don't blank)", async () => {
    // A plan with an off-catalog CHILD beside a VALID JobCard child under a valid Hero root: repair
    // prunes the off-catalog child, keeps the valid sibling + the Hero root (degrade, don't blank).
    const lastKnown: UIPlan = {
      catalogId: cat.id,
      catalogVersion: cat.version,
      root: {
        component: "Hero",
        props: { title: "Careers" },
        children: [
          { component: "GhostWidget", props: {} }, // off-catalog → pruned
          { component: "JobCard", props: { title: "Staff Eng", location: "Remote", href: "/jobs/1" } }, // valid → kept
        ],
      },
    };
    const seam = createKitFallbackSeam(cat, { resolvePlan: () => lastKnown });
    const fb = await seam.select(intent, "budget-exhausted");
    // The valid Hero (escaped title) + the valid JobCard survive; the off-catalog child is pruned.
    expect(fb.html).toContain('data-ever-component="Hero"');
    expect(fb.html).toContain("Careers");
    expect(fb.html).toContain('data-ever-component="JobCard"');
    expect(fb.html).not.toContain("GhostWidget");
    expect(fb.plan!.root.component).toBe("Hero");
    // The repaired plan is itself valid-by-construction.
    expect(validatePlan(fb.plan!, cat).ok).toBe(true);
  });

  it("inlines the kit ASSETS into the safe fallback render (theme/styles consumed here too)", async () => {
    const seam = createKitFallbackSeam(cat, {
      assets: { theme: { color: { brand: "#abc" } }, styles: [".s{}"] },
    });
    const fb = await seam.select(intent, "attempts-exhausted");
    expect(fb.html).toContain("<style data-ever-kit-style>");
    expect(fb.html).toContain("--color-brand:#abc;");
  });

  it("is deterministic for a fixed catalog (golden render, NFR-001)", async () => {
    const seam = createKitFallbackSeam(cat);
    const a = await seam.select(intent, "attempts-exhausted");
    const b = await seam.select(intent, "attempts-exhausted");
    expect(a.html).toBe(b.html);
  });
});

// ===========================================================================
// V2 ADDED COVERAGE — placement (026), MCP-Apps (025), self-heal (029).
// New behavioral tests for the v2 features this kit hosts. All externals
// (model/git/network/fs/MCP/Stripe) are in-test fakes; nothing real is touched.
// ===========================================================================

describe("placement decider (026) — added coverage", () => {
  const cleared: GatePass = {
    ok: true,
    manifest: { generatedAt: "2026-01-01T00:00:00.000Z", deps: [] },
  };
  const fullCaps: ClientRuntimeCapabilities = {
    worker: true, webgpu: true, webllm: true, promptApi: true, trustedTypesEnforced: true,
  };
  // Capable runtime, but Trusted Types is NOT enforceable (Firefox/Safari today).
  const noTrustedTypes: ClientRuntimeCapabilities = { ...fullCaps, trustedTypesEnforced: false };
  const allowWorker: PlacementProfile = {
    ...STRICT_PLACEMENT,
    clientExecution: "allow-worker",
    allowedExecutionProfiles: ["standard", "sandbox-worker"],
  };
  const req = (
    placement: PlacementRequest["optIn"]["placement"],
    extra?: Partial<PlacementRequest>,
  ): PlacementRequest => ({
    routeId: "/careers", clientId: "c1", optIn: { placement, profile: "strict" }, ...extra,
  });

  it("[FR-010] explicit 'client' opt-in under a deny profile is REFUSED (event) → server-edge", () => {
    const events: PlacementEvent[] = [];
    const d = createPlacementDecider({ onEvent: (e) => events.push(e) });
    const out = d.decide(cleared, STRICT_PLACEMENT, fullCaps, req("client"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("denied-by-profile");
    expect(events[0]!.kind).toBe("placement-refused");
    expect(events[0]!.resolvedTo).toBe("server-edge");
  });

  it("[FR-006] a non-client/non-auto explicit opt-in (e.g. 'server-sandbox') → default-server, no client tier", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowWorker, fullCaps, req("server-sandbox"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("default-server");
    expect(out.boundary).toBeUndefined();
  });

  it("[Acceptance 3] 'auto' opt-in under allow-worker + runtime detected → client/worker", () => {
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowWorker, fullCaps, req("auto"));
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
    expect(out.reason).toBe("client-eligible");
  });

  it("[FR-013/021 DEFAULT] Trusted Types unenforceable → server-edge fallback (never run without the guarantee)", () => {
    // Default: when Trusted Types cannot be enforced, do NOT run governed client code
    // without the enforcement guarantee — fall back to the server (a downgrade, observable event).
    const events: PlacementEvent[] = [];
    const d = createPlacementDecider({ onEvent: (e) => events.push(e) });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, req("client"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
    expect(out.boundary).toBeUndefined();
    expect(events[0]!.kind).toBe("placement-downgrade");
    expect(events[0]!.resolvedTo).toBe("server-edge");
  });

  it("[FR-013/021 OPT-IN] a route with onUnenforceableTrustedTypes: 'proceed' runs on the Worker boundary anyway", () => {
    // A route may explicitly accept the boundary-only guarantee (Trusted Types is defense-in-depth).
    const events: PlacementEvent[] = [];
    const d = createPlacementDecider({ onEvent: (e) => events.push(e) });
    const out = d.decide(
      cleared,
      allowWorker,
      noTrustedTypes,
      req("client", {
        optIn: { placement: "client", profile: "strict", onUnenforceableTrustedTypes: "proceed" },
      }),
    );
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
    expect(out.reason).toBe("client-eligible");
    expect(events).toHaveLength(0); // proceeding is not a downgrade
  });

  it("[FR-013/021 explicit] an explicit per-route 'server-fallback' opt-in matches the default", () => {
    const d = createPlacementDecider();
    const out = d.decide(
      cleared,
      allowWorker,
      noTrustedTypes,
      req("client", {
        optIn: { placement: "client", profile: "strict", onUnenforceableTrustedTypes: "server-fallback" },
      }),
    );
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });

  it("[FR-013 host-pin] the decider-level flag PINS the policy regardless of the per-route opt-in", () => {
    // flag:true forces server-fallback even when the route opted into 'proceed'…
    const pinFallback = createPlacementDecider({ fallbackWhenTrustedTypesUnenforceable: true });
    const a = pinFallback.decide(
      cleared,
      allowWorker,
      noTrustedTypes,
      req("client", {
        optIn: { placement: "client", profile: "strict", onUnenforceableTrustedTypes: "proceed" },
      }),
    );
    expect(a.placement).toBe("server-edge");
    expect(a.reason).toBe("trusted-types-unenforceable");

    // …and flag:false forces proceed even when the route opted into 'server-fallback'.
    const pinProceed = createPlacementDecider({ fallbackWhenTrustedTypesUnenforceable: false });
    const b = pinProceed.decide(
      cleared,
      allowWorker,
      noTrustedTypes,
      req("client", {
        optIn: { placement: "client", profile: "strict", onUnenforceableTrustedTypes: "server-fallback" },
      }),
    );
    expect(b.placement).toBe("client");
    expect(b.boundary).toBe("worker");
  });

  it("[FR-019/P3] placement carries the SAME cleared GatePass through (changes WHERE, never WHAT)", () => {
    const d = createPlacementDecider();
    const server = d.decide(cleared, STRICT_PLACEMENT, fullCaps, req("auto"));
    const client = d.decide(cleared, allowWorker, fullCaps, req("client"));
    expect(server.cleared).toBe(cleared);
    expect(client.cleared).toBe(cleared);
  });

  it("[FR-010] balanced + trusted placement profiles ALSO default-deny client execution", () => {
    expect(BALANCED_PLACEMENT.clientExecution).toBe("deny");
    expect(TRUSTED_PLACEMENT.clientExecution).toBe("deny");
    // Even resolving by name yields a default-deny profile.
    expect(resolvePlacementProfile("balanced").clientExecution).toBe("deny");
    expect(resolvePlacementProfile("trusted").clientExecution).toBe("deny");
  });

  it("[deterministic events] injected clock stamps the PlacementEvent timestamp", () => {
    const events: PlacementEvent[] = [];
    const d = createPlacementDecider({
      onEvent: (e) => events.push(e),
      now: () => new Date("2030-05-05T05:05:05.000Z"),
    });
    d.decide(cleared, STRICT_PLACEMENT, fullCaps, req("client"));
    expect(events[0]!.at).toBe("2030-05-05T05:05:05.000Z");
  });

  it("[Clarification #8 RESOLVED] the authoritative Trusted-Types-unenforceable default is server-fallback", () => {
    // The default is no longer open: the authoritative behavior is 'server-fallback'.
    expect(DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES).toBe("server-fallback");
    // A plain decider + a plain client opt-in (no per-route override) applies that default.
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowWorker, noTrustedTypes, req("client"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });
});

// ===========================================================================
// Declarative placement config (026 FR-020): a SITE-LEVEL `policy.placement`
// default PLUS a per-route override. The decider resolves the effective Trusted-Types-unenforceable
// behavior as `route ?? global policy.placement ?? "server-fallback"`. All inputs are plain parsed
// objects (the YAML/JSON parse is the caller's concern); creds-free, no network.
// ===========================================================================

describe("loadPlacementConfig + resolvePlacementOnUnenforceableTrustedTypes (FR-020)", () => {
  it("[regression] absence (undefined/null) ⇒ the SAFE default ('server-fallback')", () => {
    for (const absent of [undefined, null]) {
      const loaded = loadPlacementConfig(absent);
      expect(loaded.onUnenforceableTrustedTypes).toBe("server-fallback");
    }
  });

  it("loads a well-formed site-level default verbatim ('proceed' or 'server-fallback')", () => {
    expect(loadPlacementConfig({ onUnenforceableTrustedTypes: "proceed" }).onUnenforceableTrustedTypes).toBe("proceed");
    expect(loadPlacementConfig({ onUnenforceableTrustedTypes: "server-fallback" }).onUnenforceableTrustedTypes).toBe("server-fallback");
    // An absent key inside a present block also falls to the safe default.
    expect(loadPlacementConfig({}).onUnenforceableTrustedTypes).toBe("server-fallback");
  });

  it("[fail-loud] a non-object block, or an illegal onUnenforceableTrustedTypes, throws a typed error", () => {
    expect(() => loadPlacementConfig(42)).toThrow(PlacementConfigError);
    expect(() => loadPlacementConfig("nope")).toThrow(/must be an object/);
    expect(() => loadPlacementConfig({ onUnenforceableTrustedTypes: "whenever" })).toThrow(PlacementConfigError);
    expect(() => loadPlacementConfig({ onUnenforceableTrustedTypes: "whenever" })).toThrow(/server-fallback.*proceed|proceed.*server-fallback/);
  });

  it("[FR-020 precedence] resolves `route ?? global ?? 'server-fallback'`", () => {
    // The route override ALWAYS wins when present, regardless of the global.
    expect(resolvePlacementOnUnenforceableTrustedTypes("proceed", "server-fallback")).toBe("proceed");
    expect(resolvePlacementOnUnenforceableTrustedTypes("server-fallback", "proceed")).toBe("server-fallback");
    // No route override → the GLOBAL default applies.
    expect(resolvePlacementOnUnenforceableTrustedTypes(undefined, "proceed")).toBe("proceed");
    expect(resolvePlacementOnUnenforceableTrustedTypes(undefined, "server-fallback")).toBe("server-fallback");
    // Neither present → the SAFE hard default.
    expect(resolvePlacementOnUnenforceableTrustedTypes(undefined, undefined)).toBe("server-fallback");
    // The site default is OPTIONAL — omitting it is equivalent to the safe default (total fn).
    expect(resolvePlacementOnUnenforceableTrustedTypes(undefined)).toBe("server-fallback");
  });
});

describe("placement decider (026) — site-level `policy.placement` default + per-route override (FR-020)", () => {
  const cleared: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00.000Z", deps: [] } };
  // Trusted Types is NOT enforced — this is the branch the FR-020 default/override governs.
  const noTrustedTypes: ClientRuntimeCapabilities = {
    worker: true, webgpu: true, webllm: true, promptApi: true, trustedTypesEnforced: false,
  };
  const allowWorker: PlacementProfile = {
    ...STRICT_PLACEMENT, clientExecution: "allow-worker", allowedExecutionProfiles: ["standard", "sandbox-worker"],
  };
  // A client opt-in with NO per-route onUnenforceableTrustedTypes override → the global default decides.
  const reqNoOverride = (): PlacementRequest => ({
    routeId: "/careers", clientId: "c1", optIn: { placement: "client", profile: "strict" },
  });
  const reqOverride = (v: "proceed" | "server-fallback"): PlacementRequest => ({
    routeId: "/careers", clientId: "c1",
    optIn: { placement: "client", profile: "strict", onUnenforceableTrustedTypes: v },
  });

  it("[global default applies] a site-level 'proceed' makes a no-override route proceed on the client", () => {
    const siteProceed: LoadedPlacementConfig = loadPlacementConfig({ onUnenforceableTrustedTypes: "proceed" });
    const d = createPlacementDecider({ placementConfig: siteProceed });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqNoOverride());
    // No route override + global 'proceed' ⇒ runs on the Worker boundary despite TT unenforceable.
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
    expect(out.reason).toBe("client-eligible");
  });

  it("[global default applies] a site-level 'server-fallback' keeps a no-override route on the server", () => {
    const siteFallback: LoadedPlacementConfig = loadPlacementConfig({ onUnenforceableTrustedTypes: "server-fallback" });
    const d = createPlacementDecider({ placementConfig: siteFallback });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqNoOverride());
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });

  it("[route override wins] a route 'server-fallback' overrides a site-level 'proceed'", () => {
    const siteProceed: LoadedPlacementConfig = loadPlacementConfig({ onUnenforceableTrustedTypes: "proceed" });
    const d = createPlacementDecider({ placementConfig: siteProceed });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqOverride("server-fallback"));
    // The per-route override beats the global 'proceed' → back to the server.
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });

  it("[route override wins] a route 'proceed' overrides a site-level 'server-fallback'", () => {
    const siteFallback: LoadedPlacementConfig = loadPlacementConfig({ onUnenforceableTrustedTypes: "server-fallback" });
    const d = createPlacementDecider({ placementConfig: siteFallback });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqOverride("proceed"));
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
  });

  it("[absent both → server-fallback] no global config + no route override ⇒ the safe default", () => {
    // No placementConfig passed AND no route override → resolves to 'server-fallback'.
    const d = createPlacementDecider();
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqNoOverride());
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });

  it("[decider-level pin still wins] fallbackWhenTrustedTypesUnenforceable overrides BOTH global + route", () => {
    // The host-level pin overrides a site 'proceed' AND a route 'proceed'.
    const siteProceed: LoadedPlacementConfig = loadPlacementConfig({ onUnenforceableTrustedTypes: "proceed" });
    const d = createPlacementDecider({ placementConfig: siteProceed, fallbackWhenTrustedTypesUnenforceable: true });
    const out = d.decide(cleared, allowWorker, noTrustedTypes, reqOverride("proceed"));
    expect(out.placement).toBe("server-edge");
    expect(out.reason).toBe("trusted-types-unenforceable");
  });
});

describe("loadRoutePlacement — per-route declarative `execution:` opt-in (FR-018/FR-019/FR-020)", () => {
  // The cleared plan requires the `sandbox-worker` profile; a client-eligible runtime (Worker + TT).
  const cleared: GatePass = { ok: true, manifest: { generatedAt: "2026-01-01T00:00:00.000Z", deps: [] } };
  const clientEligible: ClientRuntimeCapabilities = {
    worker: true, webgpu: false, webllm: false, promptApi: false, trustedTypesEnforced: true,
  };

  it("[regression] absence (undefined/null) ⇒ the SAFE default (server-edge, deny, ['standard'])", () => {
    for (const absent of [undefined, null]) {
      const loaded = loadRoutePlacement(absent);
      expect(loaded.optIn).toEqual({ placement: "server-edge", profile: "strict" });
      expect(loaded.clientExecution).toBe("deny");
      expect(loaded.allowedExecutionProfiles).toEqual(["standard"]);
    }
  });

  it("parses the schema's client-tier example verbatim (placement/profile/clientExecution/allowlist)", () => {
    // docs/specs/026-client-execution-tier/contracts/placement-policy.schema.json examples[0].
    const loaded: LoadedRoutePlacement = loadRoutePlacement({
      placement: "client",
      profile: "strict",
      clientExecution: "allow-worker-quickjs",
      allowedExecutionProfiles: ["standard", "sandbox-worker"],
    });
    expect(loaded.optIn.placement).toBe("client");
    expect(loaded.optIn.profile).toBe("strict");
    expect(loaded.clientExecution).toBe("allow-worker-quickjs");
    expect(loaded.allowedExecutionProfiles).toEqual(["standard", "sandbox-worker"]);
    // The TT override is OMITTED here → the decider defers to the site-level default (three-level ladder).
    expect(loaded.optIn.onUnenforceableTrustedTypes).toBeUndefined();
  });

  it("[END-TO-END] the PARSED opt-in drives the REAL decider to the client tier (acceptance #3)", () => {
    // The whole declarative path: ever.yml `execution:` block → loadRoutePlacement → PlacementRequest.
    const loaded = loadRoutePlacement({
      placement: "client",
      profile: "strict",
      clientExecution: "allow-worker",
      allowedExecutionProfiles: ["standard", "sandbox-worker"],
    });
    // RAISE the named base profile with the parsed opt-in (the runtime does exactly this in its policy).
    const profile: PlacementProfile = {
      ...resolvePlacementProfile(loaded.optIn.profile),
      clientExecution: loaded.clientExecution,
      allowedExecutionProfiles: [...loaded.allowedExecutionProfiles],
    };
    const req: PlacementRequest = {
      routeId: "/careers",
      clientId: "c1",
      optIn: loaded.optIn, // the DECLARED ever.yml opt-in, threaded into the request (FR-020)
      requiredExecutionProfile: "sandbox-worker",
    };
    const decider = createPlacementDecider();
    const out = decider.decide(cleared, profile, clientEligible, req);
    // The declarative opt-in reached the client tier through the real decision logic.
    expect(out.placement).toBe("client");
    expect(out.boundary).toBe("worker");
    expect(out.reason).toBe("client-eligible");
  });

  it("carries a per-route onUnenforceableTrustedTypes override when declared", () => {
    const loaded = loadRoutePlacement({ placement: "client", profile: "strict", onUnenforceableTrustedTypes: "proceed" });
    expect(loaded.optIn.onUnenforceableTrustedTypes).toBe("proceed");
  });

  it("parses the server-sandbox / auto examples (non-client placements need no profile raise)", () => {
    const sandbox = loadRoutePlacement({ placement: "server-sandbox", profile: "balanced" });
    expect(sandbox.optIn.placement).toBe("server-sandbox");
    expect(sandbox.clientExecution).toBe("deny"); // schema default
    const auto = loadRoutePlacement({ placement: "auto", profile: "balanced", clientExecution: "allow-worker" });
    expect(auto.optIn.placement).toBe("auto");
    expect(auto.clientExecution).toBe("allow-worker");
  });

  it("de-duplicates allowedExecutionProfiles (schema uniqueItems)", () => {
    const loaded = loadRoutePlacement({ placement: "client", profile: "strict", allowedExecutionProfiles: ["standard", "standard", "sandbox-worker"] });
    expect(loaded.allowedExecutionProfiles).toEqual(["standard", "sandbox-worker"]);
  });

  it("[fail-loud] placement is required when a block is present (schema required)", () => {
    expect(() => loadRoutePlacement({})).toThrow(PlacementConfigError);
    expect(() => loadRoutePlacement({})).toThrow(/execution.placement is required/);
  });

  it("[fail-loud] a client placement requires a named profile (schema conditional)", () => {
    expect(() => loadRoutePlacement({ placement: "client" })).toThrow(/execution.profile is required.*client/);
  });

  it("[fail-loud] allow-worker-quickjs requires sandbox-worker in the allowlist (schema conditional, FR-009/FR-011)", () => {
    expect(() =>
      loadRoutePlacement({ placement: "client", profile: "strict", clientExecution: "allow-worker-quickjs", allowedExecutionProfiles: ["standard"] }),
    ).toThrow(/allow-worker-quickjs.*requires.*sandbox-worker/);
  });

  it("[fail-loud] an illegal enum, non-object block, or non-array allowlist throws a typed error", () => {
    expect(() => loadRoutePlacement(42)).toThrow(/must be an object/);
    expect(() => loadRoutePlacement({ placement: "iframe" })).toThrow(PlacementConfigError);
    expect(() => loadRoutePlacement({ placement: "client", profile: "nope" })).toThrow(/execution.profile/);
    expect(() => loadRoutePlacement({ placement: "client", profile: "strict", clientExecution: "yolo" })).toThrow(/execution.clientExecution/);
    expect(() => loadRoutePlacement({ placement: "client", profile: "strict", allowedExecutionProfiles: "standard" })).toThrow(/must be an array/);
    expect(() => loadRoutePlacement({ placement: "client", profile: "strict", allowedExecutionProfiles: ["standard", "sandbox-iframe"] })).toThrow(/allowedExecutionProfiles/);
  });
});

describe("MCP-Apps projection (025) — added coverage", () => {
  const catalog = makeTestCatalog();
  const grounding = (over?: Partial<McpAppsProjectionInput["grounding"]>): McpAppsProjectionInput["grounding"] => ({
    sources: { connect: ["https://api.acme.test"], resource: [], frame: [], baseUri: [] },
    declaredPermissions: [],
    dataVersion: "v1",
    intent: "careers",
    ...over,
  });
  const input = (over?: Partial<McpAppsProjectionInput>): McpAppsProjectionInput => ({
    plan: plan({ component: "Hero", props: { title: "Careers" } }, catalog),
    grounding: grounding(),
    seed: "seed-1",
    ...over,
  });

  it("[FR-006] declared permissions are surfaced verbatim into _meta.ui.permissions (least authority)", () => {
    const res = projectMcpApp(
      input({ grounding: grounding({ declaredPermissions: ["clipboard-write", "geolocation"] }) }),
    );
    expect(res._meta.ui.permissions).toEqual(["clipboard-write", "geolocation"]);
  });

  it("[FR-005/P3] deriveCsp dedupes and sorts grounded origins to concrete origins", () => {
    const csp = deriveCsp(
      grounding({
        sources: {
          connect: ["https://b.acme.test/x", "https://a.acme.test/y", "https://b.acme.test/z"],
          resource: ["https://img.acme.test/logo.png"],
          frame: [],
          baseUri: [],
        },
      }),
    );
    // Deduped to origins, sorted: a before b.
    expect(csp.connectDomains).toEqual(["https://a.acme.test", "https://b.acme.test"]);
    // resource URL collapses to its origin (path stripped).
    expect(csp.resourceDomains).toEqual(["https://img.acme.test"]);
  });

  it("[FR-002/FR-003] emits exactly one of text|blob (text here) and pins the CSP inline as <meta http-equiv>", () => {
    const res = projectMcpApp(input());
    expect(typeof res.text).toBe("string");
    expect(res.blob).toBeUndefined();
    // The bundle is inert even before the foreign host frames it: CSP pinned inline, default-src 'none'.
    expect(res.text).toContain('http-equiv="Content-Security-Policy"');
    expect(res.text).toContain("default-src 'none'");
    // The derived connect origin appears in the inline CSP.
    expect(res.text).toContain("https://api.acme.test");
  });

  it("[NFR-003] fails CLOSED on a non-URL grounded source (never a permissive CSP)", () => {
    expect(() => deriveCsp(grounding({ sources: { connect: ["not a url"], resource: [], frame: [], baseUri: [] } }))).toThrow(
      CspDerivationError,
    );
    // The whole projection inherits the fail-closed behavior (it never emits a widened bundle).
    expect(() =>
      projectMcpApp(input({ grounding: grounding({ sources: { connect: [""], resource: [], frame: [], baseUri: [] } }) })),
    ).toThrow(CspDerivationError);
  });

  it("[FR-002/FR-012] the ui:// uri folds intent + data-version + seed and is scheme-conformant", () => {
    const a = projectMcpApp(input()).uri;
    const b = projectMcpApp(input({ grounding: grounding({ dataVersion: "v2" }) })).uri;
    expect(a.startsWith("ui://")).toBe(true);
    expect(a).toContain("careers");
    // A different data-version yields a different cache uri (FR-012).
    expect(a).not.toBe(b);
  });

  it("[FR-007/FR-008] wireTools: a model-only tool is NOT app-callable; a mutating tool keeps app + needs approval", () => {
    const res = projectMcpApp(input());
    const tools: McpTool[] = [
      { name: "read_jobs", nature: { mutates: false } },
      { name: "delete_job", nature: { mutates: true } },
      { name: "internal_audit", nature: { mutates: false, modelOnly: true } },
    ];
    const wiring = wireTools(res, tools);
    expect(wiring).toHaveLength(3);
    // Every wiring uses the CURRENT resourceUri form (never the deprecated _meta['ui/resourceUri']).
    expect(wiring.every((w) => w.resourceUri === res.uri)).toBe(true);
    expect(wiring[0]!.visibility).toEqual(["model", "app"]);
    expect(wiring[1]!.visibility).toEqual(["model", "app"]); // mutate still app-visible (approval-gated)
    expect(wiring[2]!.visibility).toEqual(["model"]); // model-only → NOT app-callable
    // The mutation requires host approval (the wiring carries visibility; approval is the decision).
    expect(decideVisibility({ mutates: true }).requiresHostApproval).toBe(true);
  });

  it("[NFR-001] the Ever Zero-emitted bundle never contains an iframe (the FOREIGN host frames it)", () => {
    const res = projectMcpApp(input());
    expect(res.text).not.toContain("<iframe");
    expect(res.mimeType).toBe(MCP_APP_MIME);
  });
});

describe("self-healing codegen loop (029) — added coverage", () => {
  const intent = { id: "tier3-careers" };
  const ctx: HealContext = {
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "s1",
    routeId: "/careers",
    baseModel: { id: "m", version: "1" },
  };
  const artifact: HealedArtifact = { compiledJs: "export const x=1;", healed: false, attempts: 1 };
  const validateErr: CompileError = {
    stage: "validate",
    message: "banned construct: eval",
    ruleId: "eval",
    rejectReason: "banned-pattern",
  };
  const loadErr: CompileError = { stage: "sandbox-load", message: "module failed to instantiate in Worker" };

  function deps(over: Partial<HealControllerDeps>): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: { load: async () => ({ ok: true, artifact }) },
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      ...over,
    };
  }

  it("[Acceptance 2/FR-014] a VALIDATE (policy) failure feeds the same loop; the EXACT rule id is fed back", async () => {
    let gateCalls = 0;
    const fedBack: (CompileError | undefined)[] = [];
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async (_i, _p, fb) => { fedBack.push(fb); return "src"; } },
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: validateErr } : { ok: true }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind === "healed") expect(out.attempts).toBe(2);
    // The retry is fed the EXACT policy reject (rule id + reason), not a generic failure (FR-002/FR-014).
    // Subset match (toMatchObject): every original field survives, now ADDITIVELY carrying the full
    // re-prompt detail (Clarification #3), so the strict toEqual is relaxed + an explicit check added.
    expect(fedBack[0]).toBeUndefined();
    expect(fedBack[1]).toMatchObject(validateErr);
    expect(fedBack[1]!.ruleId).toBe("eval");
    expect(fedBack[1]!.reprompt?.detail).toContain("ruleId: eval");
  });

  it("[Acceptance 3/FR-003] a SANDBOX-LOAD failure feeds the same loop and heals on a later attempt", async () => {
    let loadCalls = 0;
    const fedBack: (CompileError | undefined)[] = [];
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async (_i, _p, fb) => { fedBack.push(fb); return "src"; } },
        sandbox: { load: async () => (++loadCalls < 2 ? { ok: false, error: loadErr } : { ok: true, artifact }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    // Subset match: the original sandbox-load error survives, now ADDITIVELY carrying the bounded
    // full re-prompt detail (Clarification #3).
    expect(fedBack[1]).toMatchObject(loadErr);
    expect(fedBack[1]!.reprompt?.detail).toContain("message: module failed to instantiate in Worker");
  });

  it("[Acceptance 11/FR-012] emits an observable event per attempt and per fallback", async () => {
    const events: HealEvent[] = [];
    const ctrl = createHealController(
      deps({
        transpile: { transpile: async () => ({ ok: false, error: validateErr }) },
        emit: (e) => events.push(e),
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    // At least one attempt event and a final fallback event, all carrying the route + a timestamp.
    expect(events.some((e) => e.kind === "attempt")).toBe(true);
    const fallbackEvt = events.find((e) => e.kind === "fallback");
    expect(fallbackEvt).toBeDefined();
    expect(fallbackEvt!.outcome).toBe("fallback");
    expect(events.every((e) => e.routeId === "/careers" && e.at === "2026-01-01T00:00:00.000Z")).toBe(true);
  });

  it("[FR-011/NFR-003] every attempt passes the SAME profile — a retry never widens it or bypasses the gate", async () => {
    const seenProfiles: string[] = [];
    let gateCalls = 0;
    const ctrl = createHealController(
      deps({
        policyGate: {
          gate: async (_js, profile) => {
            seenProfiles.push(profile.name);
            return ++gateCalls < 2 ? { ok: false, error: validateErr } : { ok: true };
          },
        },
      }),
    );
    await ctrl.heal(intent, ctx);
    // The gate ran on every attempt, always with the SAME immutable profile (never disabled).
    expect(seenProfiles).toEqual(["strict", "strict"]);
  });

  it("[FR-007] a THROWING regenerate seam degrades to a safe Tier-2 fallback by DEFAULT (no longer propagates)", async () => {
    const ctrl = createHealController(
      deps({
        regenerate: {
          generate: async () => {
            throw new Error("model provider 500");
          },
        },
      }),
    );
    // FR-007 ("MUST NOT throw on a generation failure") is now the DEFAULT: the controller catches a
    // hard THROW from the model seam, re-prompts on later attempts, and on exhaustion returns the safe
    // Tier-2 fallback — the throw never propagates. (A caller can OPT OUT via propagateThrows.)
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.kind).toBe("tier-2-template");
  });

  it("[FR-007] a hard generation throw is wrapped into a safe Tier-2 fallback (never propagates) — gap now closed", async () => {
    // Regression pin for the previously-open gap: a try/catch around the regenerate/transpile/load
    // seams converts a hard throw into the attempt's failure and degrades to the never-broken path.
    const ctrl = createHealController(
      deps({ transpile: { transpile: async () => { throw new Error("oxc crashed"); } } }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
  });

  it("[FR-014] buildValidateError tags the stage as 'validate' and carries the rule + reason through", () => {
    const err = buildValidateError({
      message: "import not allowed: lodash",
      ruleId: "lodash",
      rejectReason: "module-not-allowed",
      location: { line: 1, column: 1 },
    });
    expect(err.stage).toBe("validate");
    expect(err.ruleId).toBe("lodash");
    expect(err.rejectReason).toBe("module-not-allowed");
    expect(isRepromptable(err)).toBe(true);
  });

  it("[FR-005] temperature escalation under a single-attempt budget keeps attempt 1 at base", () => {
    const oneShot: HealContext = { ...ctx, budget: { ...ctx.budget, maxAttempts: 1 } };
    // With maxAttempts 1, attempt 1 IS the final attempt; temperature stays at base, no model bump.
    expect(paramsForAttempt(1, oneShot).temperature).toBeCloseTo(0.2);
    expect(paramsForAttempt(1, oneShot).model).toBe(oneShot.baseModel);
  });

  // RESOLVED (spec 029): neither bound is solely
  // authoritative — the loop stops at WHICHEVER BINDS FIRST. The §25 token/cost budget is a HARD
  // ceiling that can only TIGHTEN the fixed-N attempt cap, never loosen it:
  //   effective attempts = min(N, attempts-affordable-under-the-§25-budget)
  // i.e. the MORE RESTRICTIVE wins (fail-safe, the denial-of-wallet budget principle). The dual
  // bound (FR-004 fixed-N + FR-008 §25 budget) is already enforced — `heal` bounds the loop by
  // `maxAttempts` AND breaks early when `requestBudget.wouldExceed(nextParams)` — so these pin BOTH
  // disagreement directions. The number of `regenerate.generate` calls is the load-bearing proof of
  // how many attempts ACTUALLY ran (one generate per attempt), which is what "binds first" means.
  const transpileErr: CompileError = { stage: "transpile", message: "Unexpected token", location: { line: 2, column: 5 } };
  it("[FR-004/FR-008 / spec-029 §14] budget exhausts before N → the §25 ceiling binds (effective attempts < N)", async () => {
    // A budget that affords only the FIRST TWO attempts, under a generous fixed-N cap of 5. Every
    // transpile fails, so no attempt passes — without the budget the loop would run all 5; the §25
    // ceiling must TIGHTEN it to 2 and stop with `budget-exhausted`.
    const generated: number[] = [];
    const wideN: HealContext = { ...ctx, budget: { ...ctx.budget, maxAttempts: 5, requestBudget: { wouldExceed: () => generated.length >= 2, remainingMs: () => 1000, remainingCost: () => 1 } } };
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async () => { generated.push(generated.length + 1); return "src"; } },
        transpile: { transpile: async () => ({ ok: false, error: transpileErr }) },
      }),
    );
    const out = await ctrl.heal(intent, wideN);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.reason).toBe("budget-exhausted");
    // The §25 ceiling bound the loop BELOW the fixed-N cap: only the affordable attempts ran.
    expect(generated.length).toBe(2); // == min(N=5, affordable=2) — the budget tightened, not loosened
    expect(generated.length).toBeLessThan(wideN.budget.maxAttempts); // budget bound first
  });

  it("[FR-004/FR-008 / spec-029 §14] N reached before the budget → the fixed-N cap binds (stop at N)", async () => {
    // The mirror case: the §25 budget never binds (effectively unbounded), so the FIXED-N cap is the
    // one that stops the loop. Every transpile fails; the loop runs EXACTLY N=2 attempts and stops
    // with `attempts-exhausted` — the budget would have allowed more, but N is the more restrictive.
    const generated: number[] = [];
    const tightN: HealContext = { ...ctx, budget: { ...ctx.budget, maxAttempts: 2, requestBudget: { wouldExceed: () => false, remainingMs: () => 1e9, remainingCost: () => 1e9 } } };
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async () => { generated.push(generated.length + 1); return "src"; } },
        transpile: { transpile: async () => ({ ok: false, error: transpileErr }) },
      }),
    );
    const out = await ctrl.heal(intent, tightN);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.reason).toBe("attempts-exhausted");
    // The fixed-N cap bound the loop; the unbounded budget never short-circuited it.
    expect(generated.length).toBe(2); // == min(N=2, affordable=∞) — N is the binding (more restrictive) one
  });

  it("[FR-004/FR-008 / spec-029 §14] the budget is a one-way ceiling: it can only TIGHTEN N, never loosen it", async () => {
    // Same generous fixed-N (3) under two budgets. A tight budget (affords 1) tightens N→1; a wide
    // budget (affords all) leaves N intact at 3. The budget never lets the loop run MORE than N.
    const runWith = async (affordable: number, maxAttempts: number): Promise<number> => {
      const generated: number[] = [];
      const c: HealContext = { ...ctx, budget: { maxAttempts, requestBudget: { wouldExceed: () => generated.length >= affordable, remainingMs: () => 1000, remainingCost: () => 1 } } };
      const ctrl = createHealController(
        deps({
          regenerate: { generate: async () => { generated.push(1); return "src"; } },
          transpile: { transpile: async () => ({ ok: false, error: transpileErr }) },
        }),
      );
      await ctrl.heal(intent, c);
      return generated.length;
    };
    // Tight budget UNDER N → the budget binds: effective attempts = min(3, 1) = 1.
    expect(await runWith(1, 3)).toBe(1);
    // Wide budget OVER N → N binds: effective attempts = min(3, 10) = 3 (budget never loosens N).
    expect(await runWith(10, 3)).toBe(3);
  });
});

// ===========================================================================
// Heal re-prompt FULL structured diagnostic (029 Spec Clarification #3): re-prompt
// the model with the COMPLETE structured validation/diagnostic detail (not just the gate's one-line
// reject reason + ruleId), bounded so a pathological error can't blow the §25 token budget. Driven
// through the REAL createHealController — the fed-back error must now carry `.reprompt` with the full
// detail. Creds-free, no model/network.
// ===========================================================================

describe("heal re-prompt carries the FULL structured diagnostic, bounded (029 Clarification #3)", () => {
  const intent = { id: "tier3-careers" };
  const ctx: HealContext = {
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "s1",
    routeId: "/careers",
    baseModel: { id: "m", version: "1" },
  };
  const artifact: HealedArtifact = { compiledJs: "export const x=1;", healed: false, attempts: 1 };

  // A VALIDATE failure carrying the COMPLETE structured detail: rule id + reject reason + location +
  // span + the whole `ValidationResult` as `raw` (multiple prop-schema issues + the offending node).
  const fullValidateErr: CompileError = {
    stage: "validate",
    message: "prop-invalid on Hero",
    ruleId: "Hero.props",
    rejectReason: "banned-pattern",
    location: { line: 7, column: 3 },
    span: { start: { line: 7, column: 3 }, end: { line: 9, column: 1 } },
    raw: {
      ok: false,
      reason: "prop-invalid",
      node: { component: "Hero", props: { title: 123 } },
      detail: "title must be a string; cta.href must be a URL; layout must be one of [left,right]",
    },
  };

  function deps(over: Partial<HealControllerDeps>): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: { load: async () => ({ ok: true, artifact }) },
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      ...over,
    };
  }

  it("[Clarification #3] the retry feedback carries the FULL structured detail (all fields + raw issues)", async () => {
    const fedBack: (CompileError | undefined)[] = [];
    let gateCalls = 0;
    const ctrl = createHealController(
      deps({
        regenerate: { generate: async (_i, _p, fb) => { fedBack.push(fb); return "src"; } },
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: fullValidateErr } : { ok: true }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");

    // The first attempt has no feedback; the retry is fed the error WITH a populated `.reprompt`.
    expect(fedBack[0]).toBeUndefined();
    const fb = fedBack[1];
    expect(fb).toBeDefined();
    // The structured CompileError fields are still present (back-compat — the reason+ruleId survive).
    expect(fb!.ruleId).toBe("Hero.props");
    expect(fb!.rejectReason).toBe("banned-pattern");
    // …and the NEW full-detail re-prompt payload is attached and bounded.
    const reprompt = fb!.reprompt as RepromptFeedback;
    expect(reprompt).toBeDefined();
    expect(reprompt.cap).toBe(DEFAULT_REPROMPT_DETAIL_CAP);
    expect(reprompt.truncated).toBe(false);
    expect(reprompt.header).toContain("validate");
    expect(reprompt.header).toContain(String(DEFAULT_REPROMPT_DETAIL_CAP));
    // The detail flattens EVERY structured field — NOT just the one-line reason.
    expect(reprompt.detail).toContain("stage: validate");
    expect(reprompt.detail).toContain("prop-invalid on Hero"); // message
    expect(reprompt.detail).toContain("location: 7:3");
    expect(reprompt.detail).toContain("span: 7:3–9:1");
    expect(reprompt.detail).toContain("ruleId: Hero.props");
    expect(reprompt.detail).toContain("rejectReason: banned-pattern");
    // The FULL raw validation issues are surfaced (the whole ValidationResult, not a summary).
    expect(reprompt.detail).toContain("cta.href must be a URL");
    expect(reprompt.detail).toContain("layout must be one of");
  });

  it("[bounded] a pathological raw diagnostic is clipped to the cap with an explicit marker", () => {
    const huge = "X".repeat(100_000);
    const error: CompileError = { stage: "validate", message: "boom", raw: { detail: huge } };
    const built = buildRepromptFeedback(error); // default cap
    expect(built.cap).toBe(DEFAULT_REPROMPT_DETAIL_CAP);
    expect(built.truncated).toBe(true);
    expect(built.detail.length).toBeLessThanOrEqual(DEFAULT_REPROMPT_DETAIL_CAP);
    expect(built.detail).toContain("…[truncated]");
    // The leading structured fields survive even when the raw tail is clipped.
    expect(built.detail).toContain("stage: validate");
    expect(built.detail).toContain("message: boom");
  });

  it("[bounded] a custom (smaller) cap is honored and recorded in the header", () => {
    const error: CompileError = { stage: "transpile", message: "Unexpected token", raw: { extra: "y".repeat(500) } };
    const built = buildRepromptFeedback(error, 64);
    expect(built.cap).toBe(64);
    expect(built.detail.length).toBeLessThanOrEqual(64);
    expect(built.truncated).toBe(true);
    expect(built.header).toContain("64");
  });

  it("[robust] a non-positive / non-finite cap falls back to the default (a cap must bound, not erase)", () => {
    const error: CompileError = { stage: "sandbox-load", message: "boom", raw: { a: 1 } };
    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildRepromptFeedback(error, bad).cap).toBe(DEFAULT_REPROMPT_DETAIL_CAP);
    }
  });

  it("[robust] an unserializable raw diagnostic (circular / BigInt) never throws — degrades gracefully", () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular["self"] = circular;
    const e1: CompileError = { stage: "validate", message: "circular", raw: circular };
    expect(() => buildRepromptFeedback(e1)).not.toThrow();
    expect(buildRepromptFeedback(e1).detail).toContain("diagnostic:");

    const e2: CompileError = { stage: "validate", message: "bigint", raw: { n: 10n } };
    expect(() => buildRepromptFeedback(e2)).not.toThrow();
    expect(buildRepromptFeedback(e2).detail).toContain("message: bigint");
  });

  it("[no raw] an error with only a message still produces a bounded, full-of-what-exists re-prompt", () => {
    const built = buildRepromptFeedback({ stage: "transpile", message: "Unexpected end of input" });
    expect(built.truncated).toBe(false);
    expect(built.detail).toContain("stage: transpile");
    expect(built.detail).toContain("message: Unexpected end of input");
    // No location/span/ruleId/diagnostic lines when those fields are absent.
    expect(built.detail).not.toContain("diagnostic:");
    expect(built.detail).not.toContain("ruleId:");
  });

  it("[withReprompt] attaches `.reprompt` additively, preserving every other field", () => {
    const enriched = withReprompt(fullValidateErr);
    // Every original field is preserved byte-for-byte.
    expect(enriched.stage).toBe(fullValidateErr.stage);
    expect(enriched.message).toBe(fullValidateErr.message);
    expect(enriched.ruleId).toBe(fullValidateErr.ruleId);
    expect(enriched.rejectReason).toBe(fullValidateErr.rejectReason);
    expect(enriched.location).toEqual(fullValidateErr.location);
    expect(enriched.span).toEqual(fullValidateErr.span);
    expect(enriched.raw).toBe(fullValidateErr.raw);
    // …plus the new bounded full-detail payload.
    expect(enriched.reprompt?.detail).toContain("ruleId: Hero.props");
  });

  it("[throw path] a hard seam throw is fed back on the next attempt WITH a bounded re-prompt detail", async () => {
    let calls = 0;
    const fedBack: (CompileError | undefined)[] = [];
    const ctrl = createHealController(
      deps({
        // First attempt THROWS (graceful never-throw, FR-007); later attempts succeed.
        regenerate: {
          generate: async (_i, _p, fb) => {
            fedBack.push(fb);
            if (++calls < 2) throw new Error("model provider 500");
            return "src";
          },
        },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    // The retry after the throw is fed a synthetic error carrying the bounded re-prompt detail.
    const fb = fedBack[1];
    expect(fb?.reprompt).toBeDefined();
    expect(fb!.reprompt!.detail).toContain("message: model provider 500");
  });
});

// ===========================================================================
// Concrete RenderKit lowering (§58 / 025) — the no-iframe lowering reusers delegate to.
// This is the producer the proto-mcp-apps `emitBundle` "day-0 fallback" (TODO(M-render-kit)) was
// waiting for: inject `createRenderKit()` and the reuser always delegates to the REAL no-iframe
// stack instead of taking its inert-placeholder branch.
// ===========================================================================

describe("createRenderKit (§58/025) — concrete RenderKit lowering", () => {
  const catalog = makeTestCatalog();
  const p = (): UIPlan => plan({ component: "Hero", props: { title: "Open roles" } }, catalog);

  it("exposes the determinism-key identity (id/version) reusers fold into their cache key (FR-012)", () => {
    const kit = createRenderKit();
    expect(kit.id).toBe("kit-html");
    expect(kit.version).toBe("1.0.0");
    expect(typeof kit.renderInertHtml).toBe("function");
    // Identity is overridable so a reuser can pin a specific kit build into its key.
    const pinned = createRenderKit({ id: "kit-html", version: "9.9.9" });
    expect(pinned.version).toBe("9.9.9");
  });

  it("renderInertHtml produces a self-contained inert document (no iframe, no executable script)", () => {
    const html = createRenderKit().renderInertHtml(p());
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<html");
    expect(html).toContain("</html>");
    // Carries the rendered content from the REAL render stack (the visible text the human HTML shows).
    expect(html).toContain("Open roles");
    // INERT: no iframe (Constitution P6), no <script src> to a foreign origin, no inline executable
    // <script> carrying code — only the body's inert markup + the bridge boot marker.
    expect(html).not.toContain("<iframe");
    expect(/<\s*script\b[^>]*\bsrc\s*=/i.test(html)).toBe(false);
    expect(html).not.toContain("<script>"); // no bare executable inline script
    expect(html).toContain(KIT_HTML_UI_BRIDGE_BOOT);
  });

  it("is host-agnostic (NFR-007): bakes in no sandbox / Permissions-Policy / display-mode", () => {
    const html = createRenderKit().renderInertHtml(p()).toLowerCase();
    expect(html).not.toContain("permissions-policy");
    expect(html).not.toContain(" sandbox=");
    expect(html).not.toContain("skybridge");
  });

  it("is deterministic for a fixed plan (byte-reproducible — FR-012/NFR-002)", () => {
    const kit = createRenderKit();
    expect(kit.renderInertHtml(p())).toBe(kit.renderInertHtml(p()));
  });

  it("folds optional kit assets (inert <style>) into the bundle deterministically (§58.1)", () => {
    const styled = createRenderKit({ assets: { styles: [".hero{color:red}"] } });
    const html = styled.renderInertHtml(p());
    expect(html).toContain("<style");
    expect(html).toContain(".hero{color:red}");
    expect(styled.renderInertHtml(p())).toBe(html); // still deterministic with assets folded in
  });

  it("the renders-the-body invariant: the inert doc wraps the SAME body renderHtml emits", () => {
    const { html: body } = renderHtml(p());
    const doc = createRenderKit().renderInertHtml(p());
    // The kit's document is a thin inert wrapper around the real no-iframe lowering — the body is
    // present verbatim (the kit never re-implements a renderer; it REUSES renderHtml).
    expect(doc).toContain(body);
  });

  it("satisfies a reuser's `renderInertHtml`-delegation contract (the emitBundle seam, 025)", () => {
    // Replicate proto-mcp-apps `lowerToInertHtml`'s delegation rule WITHOUT importing the reuser
    // (kit is upstream; no reverse dep). A kit exposing `renderInertHtml` is ALWAYS delegated to —
    // so the reuser's inert-placeholder fallback is never taken for the default kit.
    const kit = createRenderKit();
    type ReuserRenderKit = { id: string; version: string; renderInertHtml?: (plan: UIPlan) => string };
    const lowerLikeReuser = (plan: UIPlan, k: ReuserRenderKit): string =>
      typeof k.renderInertHtml === "function" ? k.renderInertHtml(plan) : "<fallback/>";
    const lowered = lowerLikeReuser(p(), kit);
    expect(lowered).not.toBe("<fallback/>"); // delegated to the real kit, NOT the fallback branch
    expect(lowered).toContain("Open roles");
    expect(lowered).not.toContain("<iframe");
  });
});

// ===========================================================================
// HARDENING COVERAGE — additive tests for the v-next safety/robustness work.
// Every test exercises behavior that is STRICTER or MORE ROBUST than before
// while leaving all prior behavior intact (no existing test was changed).
// ===========================================================================

const TAB = String.fromCharCode(9);
const LF = String.fromCharCode(10);
const NUL = String.fromCharCode(0);

describe("policy gate hardening — banned-pattern bypass spellings (016)", () => {
  function bannedRuleId(source: string, profile = STRICT): string | undefined {
    const f = analyze(
      { source, origin: "tier-3" } as GeneratedCode,
      profile.banned,
      profile.modules,
      profile.network,
      profile.budget,
    );
    return f?.reason === "banned-pattern" ? f.ruleId : undefined;
  }

  it("flags eval via a computed global member (window['eval'](...))", () => {
    expect(bannedRuleId("window['eval']('1+1')")).toBe("eval");
    expect(bannedRuleId('globalThis["eval"]("x")')).toBe("eval");
  });

  it("flags new Function via a global-qualified / computed spelling", () => {
    expect(bannedRuleId("new globalThis.Function('return 1')")).toBe("newFunction");
    expect(bannedRuleId("new window['Function']('x')")).toBe("newFunction");
  });

  it("flags raw network egress beyond fetch: Request / XMLHttpRequest / sendBeacon", () => {
    expect(bannedRuleId("const r = new Request('https://x')")).toBe("rawFetch");
    expect(bannedRuleId("const x = new XMLHttpRequest()")).toBe("rawFetch");
    expect(bannedRuleId("navigator.sendBeacon('/log', data)")).toBe("rawFetch");
    // window-qualified fetch is still flagged (prior behavior preserved).
    expect(bannedRuleId("window.fetch('/x')")).toBe("rawFetch");
  });

  it("flags document.cookie via dotted AND computed member", () => {
    expect(bannedRuleId("document.cookie = 'a=b'")).toBe("cookieAccess");
    expect(bannedRuleId("document['cookie']")).toBe("cookieAccess");
  });

  it("flags storage via global-qualified and computed spellings", () => {
    expect(bannedRuleId("window.localStorage.getItem('k')")).toBe("storageAccess");
    expect(bannedRuleId("globalThis['sessionStorage']")).toBe("storageAccess");
    // bare spelling still flagged (prior behavior preserved).
    expect(bannedRuleId("indexedDB.open('db')")).toBe("storageAccess");
  });

  it("flags process via computed member and globalThis.process", () => {
    expect(bannedRuleId("process['env'].SECRET")).toBe("processAccess");
    expect(bannedRuleId("globalThis.process.exit(1)")).toBe("processAccess");
    // dotted spelling still flagged (prior behavior preserved).
    expect(bannedRuleId("process.env.HOME")).toBe("processAccess");
  });

  it("flags worker / websocket constructors via global-qualified spelling under strict (extra rules)", () => {
    expect(bannedRuleId("new self.Worker('w.js')")).toBe("no-worker-ctor");
    expect(bannedRuleId("new window.WebSocket('wss://x')")).toBe("no-websocket");
  });

  it("does NOT regress: clean inert code still passes every profile", () => {
    expect(bannedRuleId("export const x = 1;", STRICT)).toBeUndefined();
    expect(bannedRuleId("import { render } from 'solid-js/web';", BALANCED)).toBeUndefined();
  });

  it("extractHosts now also covers ws/wss endpoints (network egress surface, FR-006)", () => {
    const profile = STRICT; // empty network allowlist → any host rejects
    const f = analyze(
      { source: "const s = 'wss://socket.evil.test/feed';", origin: "tier-3" } as GeneratedCode,
      profile.banned,
      profile.modules,
      profile.network,
      profile.budget,
    );
    expect(f?.reason).toBe("network-not-allowed");
    expect(f?.ruleId).toBe("socket.evil.test");
  });

  it("custom extraMatchers append AFTER the §58 minimum (additive seam)", () => {
    const f = analyze(
      { source: "debugger;", origin: "tier-3" } as GeneratedCode,
      STRICT.banned,
      STRICT.modules,
      STRICT.network,
      STRICT.budget,
      { extraMatchers: [{ id: "no-debugger", re: /\bdebugger\b/ }] },
    );
    expect(f?.reason).toBe("banned-pattern");
    expect(f?.ruleId).toBe("no-debugger");
  });
});

describe("policy gate hardening — gate wiring (016)", () => {
  const ctx: GateContext = {
    routeId: "/x",
    clientId: "c",
    spend: { clientOverCap: false, routeOverCap: false },
  };
  const fixedNow = () => new Date("2026-01-01T00:00:00.000Z");

  it("passes extraMatchers through createPolicyGate (REJECTS code the matcher bans)", async () => {
    const onEvent = vi.fn();
    const gate = createPolicyGate({
      now: fixedNow,
      onEvent,
      extraMatchers: [{ id: "no-debugger", re: /\bdebugger\b/ }],
    });
    const out = await gate.gate(genCode("debugger;", "tier-3"), TRUSTED, ctx);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("banned-pattern");
      expect(out.ruleId).toBe("no-debugger");
    }
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "policy-reject", reason: "banned-pattern" }),
    );
  });

  it("a THROWING resolveDeps fails CLOSED by default (Reject, no manifest ⇒ no compile)", async () => {
    const onEvent = vi.fn();
    const gate = createPolicyGate({
      now: fixedNow,
      onEvent,
      resolveDeps: () => {
        throw new Error("registry down");
      },
    });
    const out = await gate.gate(genCode("import x from 'solid-js';", "tier-3"), TRUSTED, ctx);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe("sri-mismatch");
      expect(out.ruleId).toBe("resolve-failed");
    }
    expect(onEvent).toHaveBeenCalledOnce();
  });

  it("onResolveError:'empty-manifest' degrades a resolver fault to an empty-manifest PASS (opt-in)", async () => {
    const gate = createPolicyGate({
      now: fixedNow,
      onResolveError: "empty-manifest",
      resolveDeps: () => {
        throw new Error("registry down");
      },
    });
    const out = await gate.gate(genCode("import x from 'solid-js';", "tier-3"), TRUSTED, ctx);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.manifest.deps).toEqual([]);
  });
});

describe("SRI hardening (016)", () => {
  it("isSri / sriAlgorithm parse the digest; malformed strings are rejected", () => {
    const sri = computeSri("payload");
    expect(isSri(sri)).toBe(true);
    expect(sriAlgorithm(sri)).toBe("sha384");
    expect(DEFAULT_SRI_ALGORITHM).toBe("sha384");
    expect(isSri("not-a-digest")).toBe(false);
    expect(isSri("md5-abc")).toBe(false);
  });

  it("computeSri honors a stronger algorithm; default stays sha384 (unchanged)", () => {
    const def = computeSri("payload");
    const strong = computeSri("payload", "sha512");
    expect(def.startsWith("sha384-")).toBe(true);
    expect(strong.startsWith("sha512-")).toBe(true);
    expect(def).not.toBe(strong);
  });

  it("verifyDep recomputes with the PINNED algorithm and round-trips for sha512", () => {
    const manifest = buildManifest(
      [{ name: "p", version: "1.0.0", content: "payload" }],
      () => new Date("2026-01-01T00:00:00.000Z"),
      "sha512",
    );
    const dep = manifest.deps[0]!;
    expect(dep.integrity.startsWith("sha512-")).toBe(true);
    expect(verifyDep(dep, "payload")).toBe(true);
    expect(verifyDep(dep, "tampered")).toBe(false);
  });

  it("verifyDep fails CLOSED on a malformed pinned digest", () => {
    expect(verifyDep({ name: "p", version: "1", integrity: "garbage" as never }, "payload")).toBe(false);
  });

  it("estimateNodeCount / importRoot are exported and behave as the budget check expects", () => {
    expect(estimateNodeCount("const a = (1 + 2);")).toBeGreaterThan(0);
    expect(importRoot("@scope/pkg/sub")).toBe("@scope/pkg");
    expect(importRoot("solid-js/web")).toBe("solid-js");
    expect(importRoot("./local")).toBe("");
  });
});

describe("renderer hardening — safeHref control-char obfuscation (004/016)", () => {
  it("strips embedded control chars that mask an active scheme (java\\tscript:)", () => {
    expect(safeHref("java" + TAB + "script:alert(1)")).toBe("#");
    expect(safeHref("java" + LF + "script:alert(1)")).toBe("#");
    expect(safeHref(NUL + "javascript:alert(1)")).toBe("#");
  });

  it("a control-char-obfuscated href never reaches a live <a href> in the rendered HTML", () => {
    const catalog = makeTestCatalog();
    const { html } = renderHtml(
      plan({ component: "Hero", props: { title: "x", href: "java" + TAB + "script:alert(1)" } }, catalog),
    );
    expect(html).toContain('href="#"');
    expect(html).not.toMatch(/<a\b[^>]*\bhref="java/i);
  });

  it("does NOT regress: ordinary safe and relative hrefs still pass through", () => {
    expect(safeHref("https://example.com")).toBe("https://example.com");
    expect(safeHref("/jobs/staff-eng")).toBe("/jobs/staff-eng");
    expect(safeHref("jobs/staff-eng")).toBe("jobs/staff-eng");
  });

  it("inlined kit CSS cannot break out via a case/space-varied </style> close", () => {
    const catalog = makeTestCatalog();
    const { html } = renderHtml(
      plan({ component: "Hero", props: { title: "x" } }, catalog),
      { styles: [".a{}</ STYLE ><script>alert(1)</script>"] },
    );
    // The neutralizer escapes the closing tag so the <style> element is not prematurely closed,
    // which means the injected <script> cannot escape into an executable context.
    expect(html).not.toMatch(/<\s*\/\s*style\s*>\s*<script/i);
    // The closing-style sequence was neutralized to the inert "<\/style" form.
    expect(html).toContain("<\\/style");
  });

  it("renderHtml accepts custom href/text prop vocab (additive options; default unchanged)", () => {
    const catalog = makeTestCatalog();
    const p = plan({ component: "Hero", props: { caption: "Hello", website: "https://acme.test" } }, catalog);
    // Default vocab: neither prop is recognized as text/href.
    const def = renderHtml(p);
    expect(def.html).not.toContain("data-ever-text");
    expect(def.html).not.toContain("data-ever-link");
    // Custom vocab: now they are.
    const custom = renderHtml(p, undefined, { textProps: ["caption"], hrefProps: ["website"] });
    expect(custom.html).toContain("data-ever-text");
    expect(custom.html).toContain('href="https://acme.test"');
  });
});

describe("catalog membership hardening — prototype keys are off-catalog (004)", () => {
  const catalog = makeTestCatalog();

  it("isOnCatalog / getComponentDef treat inherited Object keys as off-catalog", () => {
    expect(isOnCatalog(catalog, "Hero")).toBe(true);
    expect(isOnCatalog(catalog, "constructor")).toBe(false);
    expect(isOnCatalog(catalog, "toString")).toBe(false);
    expect(isOnCatalog(catalog, "__proto__")).toBe(false);
    expect(getComponentDef(catalog, "Hero")?.name).toBe("Hero");
    expect(getComponentDef(catalog, "constructor")).toBeUndefined();
  });

  it("validatePlan REJECTS a component named after an Object prototype member", () => {
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      const result = validatePlan(plan({ component: name, props: {} }, catalog), catalog);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("off-catalog");
    }
  });

  it("repairOrFallback prunes a prototype-named child and keeps valid siblings", () => {
    const repaired = repairOrFallback(
      plan(
        {
          component: "Hero",
          props: { title: "keep" },
          children: [
            { component: "toString", props: {} }, // prototype key → off-catalog → pruned
            { component: "Button", props: { title: "ok" } },
          ],
        },
        catalog,
      ),
      catalog,
    );
    const names = [...walk(repaired.root)].map((n) => n.component);
    expect(names).not.toContain("toString");
    expect(names).toContain("Button");
    expect(validatePlan(repaired, catalog).ok).toBe(true);
  });

  it("defineCatalog refuses a reserved component key (e.g. 'constructor') at authoring time", () => {
    // Note: an object literal `{ __proto__: ... }` sets the prototype (no own key), so it is
    // harmless and never reaches the catalog; `constructor` IS a real own key and is rejected.
    expect(() =>
      defineCatalog({
        id: "bad",
        version: "1.0.0",
        components: { constructor: { name: "constructor", props: titleSchema() } },
      }),
    ).toThrow(CatalogError);
  });
});

describe("streaming hardening — JSON-Patch prototype pollution is rejected (004)", () => {
  const catalog = makeTestCatalog();

  it("a patch targeting __proto__ is ignored and never pollutes Object.prototype", async () => {
    await collect(
      streamPlan(
        asChunks([
          { root: { component: "Hero", props: {} } },
          { op: "add", path: "/__proto__/polluted", value: "yes" },
        ]),
        catalog,
      ),
    );
    // Object.prototype must be untouched.
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("does NOT regress: a normal prop patch still applies", async () => {
    const snapshots = await collect(
      streamPlan(
        asChunks([
          { root: { component: "Hero", props: {} } },
          { op: "replace", path: "/root/props/title", value: "Patched" },
        ]),
        catalog,
      ),
    );
    expect(snapshots[snapshots.length - 1]!.root.props.title).toBe("Patched");
  });
});

describe("self-heal hardening — FR-007 graceful never-throw is the DEFAULT (029)", () => {
  const intent = { id: "tier3" };
  const ctx: HealContext = {
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "s1",
    routeId: "/careers",
    baseModel: { id: "m", version: "1" },
  };
  const artifact: HealedArtifact = { compiledJs: "export const x=1;", healed: false, attempts: 1 };

  function deps(over: Partial<HealControllerDeps>): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: { load: async () => ({ ok: true, artifact }) },
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      ...over,
    };
  }

  it("[FR-007 DEFAULT] no flags: a persistent hard throw does NOT propagate — it degrades to the safe Tier-2 fallback", async () => {
    // The DEFAULT controller (no opt-out flags) must satisfy FR-007 "MUST NOT throw on a generation
    // failure": a hard throw from a seam is caught and the loop degrades to the never-broken fallback.
    const ctrl = createHealController(
      deps({ regenerate: { generate: async () => { throw new Error("model 500"); } } }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.kind).toBe("tier-2-template");
  });

  it("[FR-007 DEFAULT] no flags: a transient throw heals on a later attempt (re-prompted with the wrapped error)", async () => {
    let calls = 0;
    const fedBack: (CompileError | undefined)[] = [];
    const ctrl = createHealController(
      deps({
        // No opt-out flags — graceful never-throw is the default.
        regenerate: {
          generate: async (_i, _p, fb) => {
            fedBack.push(fb);
            if (++calls < 2) throw new Error("flaky transpile");
            return "ok";
          },
        },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    // The retry was fed the wrapped throw as a CompileError (re-prompt feedback, FR-002).
    expect(fedBack[1]?.message).toContain("flaky transpile");
  });

  it("[FR-007] explicit opt-in (wrapThrownAsFallback:true) matches the default: throw → safe fallback", async () => {
    const ctrl = createHealController(
      deps({
        wrapThrownAsFallback: true,
        regenerate: { generate: async () => { throw new Error("model 500"); } },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("fallback");
    if (out.kind === "fallback") expect(out.fallback.kind).toBe("tier-2-template");
  });

  it("[FR-007 OPT-OUT] propagateThrows:true restores the legacy bubble-the-throw behavior", async () => {
    const ctrl = createHealController(
      deps({
        propagateThrows: true,
        regenerate: { generate: async () => { throw new Error("model 500"); } },
      }),
    );
    await expect(ctrl.heal(intent, ctx)).rejects.toThrow("model 500");
  });

  it("[FR-007 OPT-OUT] wrapThrownAsFallback:false (explicit) also restores propagation", async () => {
    const ctrl = createHealController(
      deps({
        wrapThrownAsFallback: false,
        regenerate: { generate: async () => { throw new Error("model 500"); } },
      }),
    );
    await expect(ctrl.heal(intent, ctx)).rejects.toThrow("model 500");
  });

  it("[FR-007] an explicit opt-out wins over an explicit opt-in (the conservative, throw-visible choice)", async () => {
    const ctrl = createHealController(
      deps({
        wrapThrownAsFallback: true, // opt-in …
        propagateThrows: true, // … but an explicit opt-out wins → throw propagates
        regenerate: { generate: async () => { throw new Error("model 500"); } },
      }),
    );
    await expect(ctrl.heal(intent, ctx)).rejects.toThrow("model 500");
  });
});

// ===========================================================================
// 029 FR-005a / FR-009a — the ESCALATED-MODEL cache key (RESOLVED, Governance, Clarification #1/#5).
// The opt-in stronger-model final attempt MUST record the escalated model-version in the healed
// artifact's cacheKey, so the golden snapshot stays pinned to the escalated model and a later
// BASE-model request does NOT falsely hit it. A temperature-only heal stays BYTE-IDENTICAL to a
// first-pass key (the regression guard). Driven through the REAL createHealController — no hand-built
// outcome — so it exercises the live keying path on the passing attempt.
// ===========================================================================

describe("createHealController — escalated-model cache key (029 FR-005a/FR-009a)", () => {
  const intent = { id: "tier3-careers" };
  const BASE_MODEL = { id: "base", version: "1" };
  const STRONG_MODEL = { id: "strong", version: "2" };
  // The §10 cache key the sandbox seam stamps onto a loaded artifact (owned by 003). The heal loop
  // returns it UNCHANGED on a base-model pass and pins `modelVersion` to the escalated model on a bump.
  const KEY: CacheKey = {
    intent: "tier3-careers",
    dataVersion: "v42",
    modelVersion: modelVersionString(BASE_MODEL), // "base@1"
    seed: "seed-1",
    kitVersion: "1.0.0",
  };

  const ctxBase = (over?: Partial<HealContext>): HealContext => ({
    budget: { maxAttempts: 3, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
    policy: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false },
    profile: { name: "strict" },
    seed: "seed-1",
    routeId: "/careers",
    baseModel: BASE_MODEL,
    ...over,
  });

  // A sandbox whose loaded artifact carries the §10 KEY — so the controller has a key to (not) pin.
  const keyedSandbox = {
    load: async (js: string) => ({
      ok: true as const,
      artifact: { compiledJs: js, healed: false, attempts: 0, cacheKey: { ...KEY } } as HealedArtifact,
    }),
  };

  function deps(over: Partial<HealControllerDeps>): HealControllerDeps {
    return {
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => ({ ok: true }) },
      sandbox: keyedSandbox,
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      ...over,
    };
  }

  it("[FR-009a regression] a TEMPERATURE-ONLY heal keys IDENTICALLY to the first-pass key (model untouched)", async () => {
    // Attempt 1 fails the gate; attempt 2 (still the BASE model — bump off) passes. The healed key MUST
    // deep-equal the first-pass key: a temperature-only heal is indistinguishable from a first pass.
    let gateCalls = 0;
    const captured: HealedArtifact[] = [];
    const ctrl = createHealController(
      deps({
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: { stage: "validate", message: "eval", ruleId: "no-eval" } } : { ok: true }) },
        cache: { put: async (a) => { captured.push(a); } },
      }),
    );
    const out = await ctrl.heal(intent, ctxBase());
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    expect(out.attempts).toBe(2);
    // The healed artifact's key is byte-for-byte the first-pass key — modelVersion still the BASE.
    expect(out.artifact.cacheKey).toEqual(KEY);
    expect(out.artifact.cacheKey?.modelVersion).toBe("base@1");
    expect(captured[0]?.cacheKey).toEqual(KEY);
  });

  it("[FR-005a/FR-009a] a BUMPED final attempt records the ESCALATED model-version in the cache key", async () => {
    // Bump ON. maxAttempts 2 ⇒ attempt 2 IS the final attempt, so paramsForAttempt(2) uses STRONG_MODEL.
    // Attempt 1 fails the gate; the bumped attempt 2 passes. The healed key's modelVersion MUST be the
    // ESCALATED model-version ("strong@2"), NOT the base — every other key field stays intact.
    const bumpOn: EscalationPolicy = {
      baseTemperature: 0.2,
      temperatureStep: 0.1,
      modelBumpEnabled: true,
      finalAttemptModel: STRONG_MODEL,
    };
    // Confirm the escalation actually bumps on the final attempt (the precondition for the keying).
    const ctx = ctxBase({ budget: { maxAttempts: 2, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } }, policy: bumpOn });
    expect(paramsForAttempt(1, ctx).model).toBe(BASE_MODEL);
    expect(paramsForAttempt(2, ctx).model).toBe(STRONG_MODEL);

    let gateCalls = 0;
    const ctrl = createHealController(
      deps({
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: { stage: "validate", message: "eval", ruleId: "no-eval" } } : { ok: true }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    expect(out.attempts).toBe(2);
    // FR-009a: the escalated model-version is recorded in the key …
    expect(out.artifact.cacheKey?.modelVersion).toBe(modelVersionString(STRONG_MODEL)); // "strong@2"
    // … and ONLY modelVersion changed — the rest of the key is untouched.
    expect(out.artifact.cacheKey).toEqual({ ...KEY, modelVersion: "strong@2" });
  });

  it("[FR-009a anti-false-hit] a base-model probe does NOT hit the escalated-model artifact", async () => {
    // The escalated-model heal keys under "strong@2"; a subsequent BASE-model request (which would
    // re-derive "base@1") must NOT find it — reproducibility is preserved, never silently broken.
    const bumpOn: EscalationPolicy = { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: STRONG_MODEL };
    const ctx = ctxBase({ budget: { maxAttempts: 2, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } }, policy: bumpOn });
    const stored: HealedArtifact[] = [];
    let gateCalls = 0;
    const ctrl = createHealController(
      deps({
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: { stage: "validate", message: "eval", ruleId: "no-eval" } } : { ok: true }) },
        cache: { put: async (a) => { stored.push(a); } },
      }),
    );
    await ctrl.heal(intent, ctx);
    // The cache-first probe the runtime would run BEFORE the cold miss: match all five key fields.
    const probe = (k: CacheKey) =>
      stored.find(
        (a) =>
          a.cacheKey?.intent === k.intent &&
          a.cacheKey?.dataVersion === k.dataVersion &&
          a.cacheKey?.modelVersion === k.modelVersion &&
          a.cacheKey?.seed === k.seed &&
          a.cacheKey?.kitVersion === k.kitVersion,
      );
    // A base-model request (modelVersion "base@1") finds NOTHING …
    expect(probe(KEY)).toBeUndefined();
    // … but a request that re-derives the escalated model-version ("strong@2") DOES hit it.
    expect(probe({ ...KEY, modelVersion: "strong@2" })).toBeDefined();
  });

  it("[FR-009a] a FIRST-PASS on the base model never touches the key (no heal, no escalation)", async () => {
    // Attempt 1 passes outright on the base model. The artifact is a first-pass; its key is unchanged.
    const ctrl = createHealController(deps({}));
    const out = await ctrl.heal(intent, ctxBase());
    expect(out.kind).toBe("first-pass");
    if (out.kind !== "first-pass") throw new Error("expected first-pass");
    expect(out.artifact.cacheKey).toEqual(KEY);
    expect(out.artifact.cacheKey?.modelVersion).toBe("base@1");
  });

  it("[additive] an escalated pass with NO cacheKey present is returned untouched (keying is the cache owner's job)", async () => {
    // When the loaded artifact carries no cacheKey, there is nothing to pin — the controller must not
    // fabricate one (the cache seam assigns it later). The bump still happened; the artifact is intact.
    const bumpOn: EscalationPolicy = { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: STRONG_MODEL };
    const ctx = ctxBase({ budget: { maxAttempts: 2, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } }, policy: bumpOn });
    let gateCalls = 0;
    const ctrl = createHealController(
      deps({
        sandbox: { load: async (js: string) => ({ ok: true, artifact: { compiledJs: js, healed: false, attempts: 0 } }) }, // no cacheKey
        policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: { stage: "validate", message: "eval", ruleId: "no-eval" } } : { ok: true }) },
      }),
    );
    const out = await ctrl.heal(intent, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    expect(out.artifact.cacheKey).toBeUndefined(); // nothing fabricated
  });

  it("modelVersionString renders a ModelRef as the canonical `id@version` cache-key string", () => {
    expect(modelVersionString(BASE_MODEL)).toBe("base@1");
    expect(modelVersionString(STRONG_MODEL)).toBe("strong@2");
  });
});

// ===========================================================================
// 029 T029 — the DECLARATIVE heal-policy loader (ever.yml `heal` block → EscalationPolicy + bound).
// Validates against contracts/escalation-policy.schema.json; absence ⇒ the default; a malformed
// override fails loud (HealPolicyError); the budgetBinding overrides are accepted-but-deferred.
// ===========================================================================

describe("loadHealPolicy — declarative heal policy (029 T029)", () => {
  it("[regression] absence (undefined/null) ⇒ the DEFAULT policy + default attempt bound", () => {
    for (const absent of [undefined, null]) {
      const loaded = loadHealPolicy(absent);
      expect(loaded.policy).toEqual(DEFAULT_HEAL_POLICY);
      expect(loaded.maxAttempts).toBe(DEFAULT_HEAL_MAX_ATTEMPTS);
      expect(loaded.budgetBinding).toBe("whichever-binds-first");
      expect(loaded.fallbackOnExhaustion).toBe("tier-2-template");
      expect(loaded.healedAtMostOnce).toBe(true);
      expect(loaded.warnings).toEqual([]);
    }
  });

  it("loads a well-formed block into the exact EscalationPolicy + bound (temperature-only default)", () => {
    const loaded = loadHealPolicy({
      maxAttempts: 4,
      escalation: { baseTemperature: 0.3, temperatureStep: 0.2, modelBumpEnabled: false },
      fallback: { onExhaustion: "constrained-dsl" },
    });
    expect(loaded.maxAttempts).toBe(4);
    expect(loaded.policy).toEqual({ baseTemperature: 0.3, temperatureStep: 0.2, modelBumpEnabled: false });
    expect(loaded.fallbackOnExhaustion).toBe("constrained-dsl");
  });

  it("loads the opt-in stronger-model final attempt, bridging `id@version` → a ModelRef", () => {
    const loaded = loadHealPolicy({
      maxAttempts: 3,
      escalation: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: "strong@2" },
    });
    expect(loaded.policy.modelBumpEnabled).toBe(true);
    expect(loaded.policy.finalAttemptModel).toEqual({ id: "strong", version: "2" });
    // The loaded model round-trips against the cache-key string an escalated-model heal records.
    expect(modelVersionString(loaded.policy.finalAttemptModel!)).toBe("strong@2");
  });

  it("bridges a BARE model id (no @version) to a default version", () => {
    const loaded = loadHealPolicy({
      escalation: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: "gpt-strong" },
    });
    expect(loaded.policy.finalAttemptModel).toEqual({ id: "gpt-strong", version: "1" });
  });

  it("[fail-loud] rejects an out-of-range maxAttempts (schema 1..8)", () => {
    expect(() => loadHealPolicy({ maxAttempts: 0 })).toThrow(HealPolicyError);
    expect(() => loadHealPolicy({ maxAttempts: 9 })).toThrow(HealPolicyError);
    expect(() => loadHealPolicy({ maxAttempts: 2.5 })).toThrow(/integer/);
  });

  it("[fail-loud] rejects an unknown budgetBinding and an out-of-range temperature", () => {
    expect(() => loadHealPolicy({ budgetBinding: "whoever-feels-like-it" })).toThrow(HealPolicyError);
    expect(() => loadHealPolicy({ escalation: { baseTemperature: 3, temperatureStep: 0.1 } })).toThrow(/baseTemperature/);
    expect(() => loadHealPolicy({ escalation: { baseTemperature: 0.2, temperatureStep: 5 } })).toThrow(/temperatureStep/);
  });

  it("[fail-loud] modelBumpEnabled:true without a finalAttemptModel throws (a bump with no model is a no-op)", () => {
    expect(() => loadHealPolicy({ escalation: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true } })).toThrow(/finalAttemptModel/);
  });

  it("[fail-loud] a non-object heal block, and disabling the healedAtMostOnce invariant, both throw", () => {
    expect(() => loadHealPolicy(42)).toThrow(HealPolicyError);
    expect(() => loadHealPolicy("nope")).toThrow(/must be an object/);
    expect(() => loadHealPolicy({ healedAtMostOnce: false })).toThrow(/invariant/);
  });

  it("a non-default budgetBinding is ACCEPTED + validated but applies the resolved default with a warning", () => {
    // The override is a legal schema enum value, so it does not throw; but its operational semantics
    // are pending a decision (029 Clarification #2), so the loader applies the resolved default
    // binding and records a warning — it never silently changes the loop's bound semantics.
    for (const binding of ["attempts-only", "budget-only"] as const) {
      const loaded = loadHealPolicy({ maxAttempts: 3, budgetBinding: binding, escalation: { baseTemperature: 0.2, temperatureStep: 0.1 } });
      expect(loaded.budgetBinding).toBe("whichever-binds-first"); // resolved default applied
      expect(loaded.warnings.some((w) => w.includes(binding))).toBe(true);
    }
  });

  it("a loaded policy threads through the REAL heal loop: the escalated-model key uses the loaded model", async () => {
    // End-to-end proof of CR-6 threading: a loaded bump-on policy drives createHealController and the
    // escalated-model heal keys under the model the ever.yml declared (closing the CR-1 ↔ CR-6 loop).
    const loaded = loadHealPolicy({
      maxAttempts: 2,
      escalation: { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: true, finalAttemptModel: "strong@2" },
    });
    const KEY: CacheKey = { intent: "i", dataVersion: "v1", modelVersion: "base@1", seed: "s", kitVersion: "k@1" };
    const ctx: HealContext = {
      budget: { maxAttempts: loaded.maxAttempts, requestBudget: { wouldExceed: () => false, remainingMs: () => 5000, remainingCost: () => 1 } },
      policy: loaded.policy,
      profile: { name: "strict" },
      seed: "s",
      routeId: "/r",
      baseModel: { id: "base", version: "1" },
    };
    let gateCalls = 0;
    const ctrl = createHealController({
      regenerate: { generate: async () => "export const x=1;" },
      transpile: { transpile: async () => ({ ok: true, js: "export const x=1;" }) },
      policyGate: { gate: async () => (++gateCalls < 2 ? { ok: false, error: { stage: "validate", message: "eval", ruleId: "no-eval" } } : { ok: true }) },
      sandbox: { load: async (js: string) => ({ ok: true, artifact: { compiledJs: js, healed: false, attempts: 0, cacheKey: { ...KEY } } }) },
      cache: { put: async () => {} },
      fallback: { select: async (_i, reason) => ({ kind: "tier-2-template", reason }) },
    });
    const out = await ctrl.heal({ id: "i" }, ctx);
    expect(out.kind).toBe("healed");
    if (out.kind !== "healed") throw new Error("expected healed");
    expect(out.artifact.cacheKey?.modelVersion).toBe("strong@2");
  });
});

// ===========================================================================
// Day-0 / bare-kit inert-DATA fallback (residual 025 / TODO(M-render-kit)) — the kit-owned escape
// hatch. The kit OWNS the renderer (CON-001), so it publishes BOTH lowering producers: the full
// no-iframe render AND this render-free inert-DATA placeholder. A reuser (e.g. proto-mcp-apps's
// emitBundle) DELEGATES to one of them through the SAME RenderKit shape — never re-implementing a
// renderer. All externals are pure functions; nothing real is touched (creds-free).
// ===========================================================================

describe("renderInertDataFallback (025) — kit-owned day-0 inert-DATA escape hatch", () => {
  const catalog = makeTestCatalog();
  const p = (): UIPlan =>
    plan({ component: "Hero", props: { title: "Open roles" } }, catalog);

  it("emits a self-contained inert document carrying the plan as inert JSON DATA (not code)", () => {
    const html = renderInertDataFallback(p());
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<html");
    expect(html).toContain("</html>");
    // The plan rides as inert DATA in a NON-executable application/json script (data, not code).
    expect(html).toContain(`<script type="application/json" id="${KIT_HTML_INERT_PLAN_ID}">`);
    // The plan's content is present as serialized DATA inside that block.
    expect(html).toContain("Open roles");
    expect(html).toContain("test.kit");
    // Carries the same bridge boot marker the full render path uses.
    expect(html).toContain(KIT_HTML_UI_BRIDGE_BOOT);
  });

  it("is INERT: no iframe, no <script src>, no bare executable inline <script> (Constitution P6)", () => {
    const html = renderInertDataFallback(p());
    expect(html).not.toContain("<iframe");
    // No <script src> to a foreign origin.
    expect(/<\s*script\b[^>]*\bsrc\s*=/i.test(html)).toBe(false);
    // The only script is the typed application/json DATA block — never a bare executable <script>.
    expect(html).not.toContain("<script>");
  });

  it("is host-agnostic (NFR-007): bakes in no sandbox / Permissions-Policy / display-mode", () => {
    const html = renderInertDataFallback(p()).toLowerCase();
    expect(html).not.toContain("permissions-policy");
    expect(html).not.toContain(" sandbox=");
    expect(html).not.toContain("<base");
  });

  it("is deterministic for a fixed plan (byte-reproducible — FR-012/NFR-002)", () => {
    expect(renderInertDataFallback(p())).toBe(renderInertDataFallback(p()));
  });

  it("is deterministic regardless of property INSERTION order in the plan (stable key order)", () => {
    // Same logical plan, different key insertion order at the prop AND top level.
    const a: UIPlan = {
      root: { component: "Hero", props: { title: "X", subtitle: "Y" } },
      catalogId: "test.kit",
      catalogVersion: "2.1.0",
    };
    const b: UIPlan = {
      catalogVersion: "2.1.0",
      catalogId: "test.kit",
      root: { props: { subtitle: "Y", title: "X" }, component: "Hero" },
    };
    expect(renderInertDataFallback(a)).toBe(renderInertDataFallback(b));
  });

  it("neutralizes a </script> sequence in plan DATA so it can never close the data block early", () => {
    const malicious = plan(
      { component: "Hero", props: { title: "</script><script>alert(1)</script>" } },
      catalog,
    );
    const html = renderInertDataFallback(malicious);
    // The injected closing tag is escaped to < form inside the JSON, never a literal that could
    // close the application/json block and open an executable <script>.
    expect(html).toContain("\\u003c");
    expect(html).not.toMatch(/<\s*\/\s*script\s*>\s*<\s*script\s*>/i);
    // No bare executable inline script slipped through.
    expect(html).not.toContain("<script>alert(1)");
  });

  it("the embedded JSON DATA still round-trips back to the original plan (valid JSON, just escaped)", () => {
    const html = renderInertDataFallback(p());
    const m = html.match(
      new RegExp(
        `<script type="application/json" id="${KIT_HTML_INERT_PLAN_ID}">([\\s\\S]*?)</script>`,
      ),
    );
    expect(m).not.toBeNull();
    const parsed = JSON.parse(m![1]!) as UIPlan;
    expect(parsed.catalogId).toBe("test.kit");
    expect(parsed.root.component).toBe("Hero");
    expect(parsed.root.props.title).toBe("Open roles");
  });
});

describe("createRenderKit lowering: 'data-fallback' (025) — escape hatch through the SAME seam", () => {
  const catalog = makeTestCatalog();
  const p = (): UIPlan =>
    plan({ component: "Hero", props: { title: "Open roles" } }, catalog);

  it("default lowering ('render') is UNCHANGED: byte-identical to before, full render stack", () => {
    // The default kit still produces the full-render document (prior behavior preserved).
    const def = createRenderKit();
    const explicit = createRenderKit({ lowering: "render" });
    expect(def.renderInertHtml(p())).toBe(explicit.renderInertHtml(p()));
    // It runs the real render stack — the visible text is rendered into markup (not just JSON data).
    expect(def.renderInertHtml(p())).toContain("data-ever-root");
  });

  it("'data-fallback' routes renderInertHtml through the kit-owned inert-DATA escape hatch", () => {
    const kit = createRenderKit({ lowering: "data-fallback" });
    expect(kit.id).toBe("kit-html"); // SAME RenderKit shape (a reuser delegates identically)
    const viaKit = kit.renderInertHtml(p());
    // Equivalent to calling the standalone producer directly.
    expect(viaKit).toBe(renderInertDataFallback(p()));
    // It is the inert-DATA document, not the full render.
    expect(viaKit).toContain(`id="${KIT_HTML_INERT_PLAN_ID}"`);
    expect(viaKit).not.toContain("data-ever-root");
  });

  it("'data-fallback' is still iframe-free and deterministic (the inert contract holds)", () => {
    const kit = createRenderKit({ lowering: "data-fallback" });
    expect(kit.renderInertHtml(p())).not.toContain("<iframe");
    expect(kit.renderInertHtml(p())).toBe(kit.renderInertHtml(p()));
  });

  it("a reuser's delegate-if-present rule resolves the data-fallback kit too (no re-implementation)", () => {
    // Replicate the reuser's lowering rule WITHOUT importing the reuser (kit is upstream): a kit
    // exposing renderInertHtml is ALWAYS delegated to. Both kit lowerings satisfy that contract, so
    // the reuser never re-implements a renderer for EITHER path (CON-001).
    type ReuserRenderKit = { id: string; version: string; renderInertHtml?: (plan: UIPlan) => string };
    const lowerLikeReuser = (plan: UIPlan, k: ReuserRenderKit): string =>
      typeof k.renderInertHtml === "function" ? k.renderInertHtml(plan) : "<reuser-fallback/>";

    const renderKit = createRenderKit();
    const dataKit = createRenderKit({ lowering: "data-fallback" });
    // Neither delegation falls back to the reuser's own placeholder — both are kit-owned producers.
    expect(lowerLikeReuser(p(), renderKit)).not.toBe("<reuser-fallback/>");
    expect(lowerLikeReuser(p(), dataKit)).not.toBe("<reuser-fallback/>");
    // The data-fallback kit yields the kit-owned inert-DATA document.
    expect(lowerLikeReuser(p(), dataKit)).toContain(`id="${KIT_HTML_INERT_PLAN_ID}"`);
  });
});

// ===========================================================================
// Policy gate — comment/string-aware banned scan (016 FR-004, the M2 precision win)
// ===========================================================================
//
// These assert the §58 SECURITY contract is preserved EXACTLY while removing false positives:
//   (a) every real banned construct is still caught (dotted AND computed-member-key spellings);
//   (b) a banned TOKEN that appears ONLY inside a string literal or a comment no longer trips;
//   (c) the adversarial carve-outs hold (escaped quotes, unterminated regions fail SAFE, the
//       module/network/budget checks are unaffected because they still read the un-redacted source).
// A regression that lets a banned construct through here would be a security hole, so the "still
// caught" half is the load-bearing invariant; the precision half must never weaken it.

describe("policy analyze — comment/string-aware banned scan (FR-004 precision)", () => {
  // The full §58 minimum banned set (every rule active) so each spelling is exercised.
  const BANNED_ALL: BannedPatternSet = {
    eval: true,
    newFunction: true,
    rawFetch: true,
    cookieAccess: true,
    storageAccess: true,
    processAccess: true,
  };
  // Permissive non-banned axes so ONLY the banned check can fire (isolates the unit under test).
  const OPEN_MODULES: ModuleAllowlist = { allow: [] };
  const OPEN_NETWORK: NetworkAllowlist = { allow: [] };
  const HUGE_BUDGET: Budget = {
    maxImports: 1000,
    maxExecutionMs: 1000,
    maxNodeCount: 1_000_000,
    perClientCap: { window: "minute", maxTier3: 9 },
    perRouteCap: { window: "minute", maxTier3: 9 },
  };
  const bannedFinding = (source: string, banned: BannedPatternSet = BANNED_ALL) =>
    analyze({ source, origin: "tier-3" } as GeneratedCode, banned, OPEN_MODULES, OPEN_NETWORK, HUGE_BUDGET);

  // --- (a) REAL violations are still caught (dotted/call spellings, code position) ------------
  describe("real violations are still caught (no regression in code position)", () => {
    const realInCode: ReadonlyArray<readonly [string, string, string]> = [
      ["eval()", "const x = eval(payload);", "eval"],
      ["new Function()", 'const f = new Function("a", "return a");', "newFunction"],
      ["fetch()", "await fetch(remoteUrl);", "rawFetch"],
      ["new Request()", 'const r = new Request("/x");', "rawFetch"],
      ["new XMLHttpRequest()", "const r = new XMLHttpRequest();", "rawFetch"],
      ["navigator.sendBeacon()", "navigator.sendBeacon(u, d);", "rawFetch"],
      ["document.cookie (dotted)", "const c = document.cookie;", "cookieAccess"],
      ["localStorage (bare)", "localStorage.setItem(k, v);", "storageAccess"],
      ["window.sessionStorage (qualified)", "window.sessionStorage.clear();", "storageAccess"],
      ["process.env (dotted)", "const s = process.env.SECRET;", "processAccess"],
      ["globalThis.process.env", "const s = globalThis.process.env.X;", "processAccess"],
    ];
    it.each(realInCode)("%s ⇒ banned (%s)", (_label, src, ruleId) => {
      const f = bannedFinding(src);
      expect(f?.reason).toBe("banned-pattern");
      expect(f?.ruleId).toBe(ruleId);
    });
  });

  // --- (a') computed-member-key bypasses STILL caught (scanStrings: read original source) ------
  describe("computed-member-key bypasses are still caught (security carve-out)", () => {
    const bracketBypass: ReadonlyArray<readonly [string, string, string]> = [
      ['window["eval"]()', 'window["eval"](payload);', "eval"],
      ["self['eval']()", "self['eval'](payload);", "eval"],
      ['new window["Function"]()', 'const f = new window["Function"]();', "newFunction"],
      ['document["cookie"]', 'const c = document["cookie"];', "cookieAccess"],
      ['window["localStorage"]', 'window["localStorage"].clear();', "storageAccess"],
      ['process["env"]', 'const p = process["env"];', "processAccess"],
      ["globalThis.process['env']", "const p = globalThis.process['env'];", "processAccess"],
    ];
    it.each(bracketBypass)("%s ⇒ banned (%s)", (_label, src, ruleId) => {
      const f = bannedFinding(src);
      expect(f?.reason).toBe("banned-pattern");
      expect(f?.ruleId).toBe(ruleId);
    });
  });

  // --- (b) THE PRECISION WIN: banned tokens inside strings/comments are NO LONGER false positives -
  describe("banned tokens inside strings/comments are ignored (the precision win)", () => {
    const inertText: ReadonlyArray<readonly [string, string]> = [
      ["eval in line comment", "// never call eval(userInput) here\nexport const x = 1;"],
      ["eval in block comment", "/* eval(x) is forbidden by policy */\nexport const x = 1;"],
      ["eval in a data string", 'export const help = "do not use eval() in app code";'],
      ["new Function in comment", "// example: new Function('a') — banned\nexport const x = 1;"],
      ["fetch in a data string", 'export const doc = "call fetch() to load data";'],
      ["document.cookie in string", 'export const note = "document.cookie is blocked";'],
      ["localStorage in comment", "/* localStorage is denied on this tier */\nexport const z = 1;"],
      ["process.env in string", 'export const tip = "read process.env at boot only";'],
      [
        "a bracketed bypass that is itself just string data",
        'export const sample = "window[\\"eval\\"]() would be blocked";',
      ],
      [
        "a JSDoc mentioning every sink",
        "/**\n * Banned: eval(), new Function(), fetch(), document.cookie,\n * localStorage, process.env. This is documentation only.\n */\nexport const ok = 1;",
      ],
    ];
    it.each(inertText)("%s ⇒ NOT banned", (_label, src) => {
      expect(bannedFinding(src)).toBeUndefined();
    });

    it("the SAME token is inert in a string but caught one line later in code", () => {
      // Proves the redaction is positional, not a blunt 'contains' suppression.
      const inertOnly = 'export const label = "press eval to run";';
      expect(bannedFinding(inertOnly)).toBeUndefined();
      const alsoCode = `${inertOnly}\neval(payload);`;
      expect(bannedFinding(alsoCode)?.ruleId).toBe("eval");
    });
  });

  // --- (c) adversarial safety: escapes + unterminated regions FAIL SAFE ------------------------
  describe("adversarial inputs fail safe (never hide a real construct)", () => {
    it("an escaped quote inside a string does not re-expose the tail as code", () => {
      // The \" must NOT close the string early; the trailing eval-text stays INSIDE the string ⇒ inert.
      const src = 'export const s = "a\\" eval(x) still inside string";';
      expect(bannedFinding(src)).toBeUndefined();
    });

    it("a real construct AFTER a properly-closed escaped string is still caught", () => {
      const src = 'const s = "a\\"b"; eval(payload);';
      expect(bannedFinding(src)?.ruleId).toBe("eval");
    });

    it("an UNTERMINATED string does not swallow a following newline + real construct (fail safe)", () => {
      // Hostile truncation: an opening quote with no close. A naive stripper would redact the rest of
      // the file as 'inside a string' and miss the eval. Single/double strings stop at the newline.
      const src = 'const s = "oops no close;\neval(payload);';
      expect(bannedFinding(src)?.ruleId).toBe("eval");
    });

    it("an UNTERMINATED block comment redacts only itself, not earlier code", () => {
      // The real eval() precedes the dangling /* … so it must still be caught.
      const src = "eval(payload);\n/* dangling comment with eval( text and no close";
      expect(bannedFinding(src)?.ruleId).toBe("eval");
    });
  });

  // --- (c') the OTHER checks are unaffected: they still read the un-redacted source -----------
  describe("module/network checks are unaffected by banned-scan redaction", () => {
    it("a disallowed import is still rejected (import specifier lives inside quotes)", () => {
      const f = analyze(
        { source: "import x from 'lodash';", origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        { allow: ["solid-js"] },
        OPEN_NETWORK,
        HUGE_BUDGET,
      );
      expect(f?.reason).toBe("module-not-allowed");
      expect(f?.ruleId).toBe("lodash");
    });

    it("a disallowed network host is still rejected (URL lives inside a string literal)", () => {
      const f = analyze(
        { source: 'const u = "https://evil.example.com/x";', origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        OPEN_MODULES,
        { allow: [] },
        HUGE_BUDGET,
      );
      expect(f?.reason).toBe("network-not-allowed");
      expect(f?.ruleId).toBe("evil.example.com");
    });
  });

  // --- (d) the §58 floor still wins first; extra matchers are additive + can opt into strings ---
  describe("ordering + extension seam are preserved", () => {
    it("the §58 minimum fires BEFORE any custom matcher (floor wins first)", () => {
      // Source trips both the built-in eval rule and a custom rule; the built-in must win.
      const f = analyze(
        { source: "eval(x); customDanger();", origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        OPEN_MODULES,
        OPEN_NETWORK,
        HUGE_BUDGET,
        { extraMatchers: [{ id: "custom", re: /customDanger\s*\(/ }] },
      );
      expect(f?.ruleId).toBe("eval");
    });

    it("a custom matcher ALSO ignores strings/comments by default (code-only view)", () => {
      const inert = 'export const note = "customDanger() is discouraged";';
      const f = analyze(
        { source: inert, origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        OPEN_MODULES,
        OPEN_NETWORK,
        HUGE_BUDGET,
        { extraMatchers: [{ id: "custom", re: /customDanger\s*\(/ }] },
      );
      expect(f).toBeUndefined();
      // …but the same construct in code position IS caught by the custom matcher.
      const f2 = analyze(
        { source: "customDanger();", origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        OPEN_MODULES,
        OPEN_NETWORK,
        HUGE_BUDGET,
        { extraMatchers: [{ id: "custom", re: /customDanger\s*\(/ }] },
      );
      expect(f2?.ruleId).toBe("custom");
    });

    it("a custom matcher can opt into the ORIGINAL source via scanStrings (quoted-key intent)", () => {
      const f = analyze(
        { source: 'obj["danger"];', origin: "tier-3" } as GeneratedCode,
        BANNED_ALL,
        OPEN_MODULES,
        OPEN_NETWORK,
        HUGE_BUDGET,
        { extraMatchers: [{ id: "bracket-danger", re: /\[\s*["'`]danger["'`]\s*\]/, scanStrings: true }] },
      );
      expect(f?.ruleId).toBe("bracket-danger");
    });
  });

  // --- redactStringsAndComments unit behavior (length-preserving + correctness) ---------------
  describe("redactStringsAndComments (the pre-pass)", () => {
    it("is length-preserving (positions stay byte-stable for the budget proxy)", () => {
      const src = 'const s = "abc"; // tail comment\n/* blk */ const n = 1;';
      expect(redactStringsAndComments(src)).toHaveLength(src.length);
    });

    it("preserves newlines verbatim so line geometry is untouched", () => {
      const src = 'const s = "line1\\nstill";\n/* a\nb */\nconst n = 1;';
      const out = redactStringsAndComments(src);
      // Count of real newlines (outside escapes) is identical.
      const nl = (str: string) => (str.match(/\n/g) ?? []).length;
      expect(nl(out)).toBe(nl(src));
    });

    it("blanks string contents but keeps the delimiters and surrounding code", () => {
      const out = redactStringsAndComments('const x = "eval(y)"; const z = 1;');
      expect(out).not.toContain("eval");
      expect(out).toContain('"'); // delimiters retained
      expect(out).toContain("const x ="); // code outside the string retained
      expect(out).toContain("const z = 1;");
    });

    it("blanks comment contents but leaves code on the next line", () => {
      const out = redactStringsAndComments("// eval(x)\nconst z = 1;");
      expect(out).not.toContain("eval");
      expect(out).toContain("const z = 1;");
    });

    it("leaves code with no strings/comments byte-identical", () => {
      const src = "export const x = 1 + 2; function f(a){ return a; }";
      expect(redactStringsAndComments(src)).toBe(src);
    });
  });
});

// ---------------------------------------------------------------------------
// RenderEngine.schema (P3 core-renderschema): the kit advertises its OWN per-catalog Standard Schema
// so the runtime validates IR against THIS catalog rather than its conservative default (FR-009).
// ---------------------------------------------------------------------------
describe("createCatalogIrSchema + asCoreRenderEngine().schema (P3 core-renderschema)", () => {
  /** Run a schema's sync `~standard.validate` and report whether it FAILED (surfaced `issues`). */
  function rejects(schema: { "~standard": { validate: (v: unknown) => unknown } }, ir: unknown): boolean {
    const result = schema["~standard"].validate(ir);
    expect(result).not.toBeInstanceOf(Promise); // the catalog schema is synchronous
    return "issues" in (result as object) && (result as { issues?: unknown }).issues !== undefined;
  }

  it("ACCEPTS an on-catalog IR node (type is a declared component)", () => {
    const schema = createCatalogIrSchema(defaultCatalog); // Hero/JobsBoard/JobCard
    expect(rejects(schema, { type: "Hero", props: { title: "Hi" } })).toBe(false);
  });

  it("REJECTS an OFF-catalog IR node — richer than the default (which accepts any string `type`)", () => {
    const schema = createCatalogIrSchema(defaultCatalog);
    // `{ type: "NotAComponent" }` is a structurally-valid node the runtime DEFAULT_RENDER_KIT_SCHEMA
    // would ACCEPT (non-empty string `type`); the kit's catalog schema rejects it as off-catalog.
    expect(rejects(schema, { type: "NotAComponent", props: {} })).toBe(true);
  });

  it("REJECTS a `type`-less bag and a primitive IR (the structural floor, FR-009)", () => {
    const schema = createCatalogIrSchema(defaultCatalog);
    expect(rejects(schema, { props: { label: "x" } })).toBe(true); // no `type`
    expect(rejects(schema, "not-a-node")).toBe(true); // primitive
    expect(rejects(schema, null)).toBe(true);
    expect(rejects(schema, [])).toBe(true); // array, not an object node
  });

  it("validates children RECURSIVELY — an off-catalog descendant is rejected", () => {
    const schema = createCatalogIrSchema(defaultCatalog);
    const onCatalogTree = {
      type: "JobsBoard",
      props: { heading: "Open roles" },
      children: [{ type: "JobCard", props: { title: "Eng", location: "Remote", href: "/x" } }],
    };
    expect(rejects(schema, onCatalogTree)).toBe(false);

    const offCatalogChild = {
      type: "JobsBoard",
      props: { heading: "Open roles" },
      children: [{ type: "Ghost", props: {} }], // a child not in the catalog
    };
    expect(rejects(schema, offCatalogChild)).toBe(true);
  });

  it("honours the catalog's null-prototype membership — an Object-inherited key is off-catalog", () => {
    const schema = createCatalogIrSchema(defaultCatalog);
    // `{ type: "toString" }` must NOT resolve to a prototype member (isOnCatalog is own-property only).
    expect(rejects(schema, { type: "toString", props: {} })).toBe(true);
    expect(rejects(schema, { type: "constructor", props: {} })).toBe(true);
  });

  it("tracks the catalog it was built from — a node valid for one catalog is off-catalog for another", () => {
    const otherCatalog = defineCatalog({
      id: "other.kit",
      version: "1.0.0",
      components: {
        Widget: { name: "Widget", props: defaultCatalog.components.Hero!.props },
      },
    });
    const heroSchema = createCatalogIrSchema(defaultCatalog);
    const widgetSchema = createCatalogIrSchema(otherCatalog);
    // `Hero` is in defaultCatalog but NOT in otherCatalog (and vice-versa for `Widget`).
    expect(rejects(heroSchema, { type: "Hero", props: { title: "Hi" } })).toBe(false);
    expect(rejects(widgetSchema, { type: "Hero", props: { title: "Hi" } })).toBe(true);
    expect(rejects(widgetSchema, { type: "Widget", props: { title: "Hi" } })).toBe(false);
  });

  it("asCoreRenderEngine ADVERTISES the catalog schema on its `schema` field (the seam the runtime prefers)", () => {
    const engine = asCoreRenderEngine(defaultCatalog);
    expect(engine.schema).toBeDefined();
    // It is a conforming Standard Schema carrier...
    expect(engine.schema!["~standard"].version).toBe(1);
    expect(typeof engine.schema!["~standard"].validate).toBe("function");
    // ...and it is the kit's catalog schema: on-catalog passes, off-catalog is rejected.
    expect(rejects(engine.schema!, { type: "Hero", props: { title: "Hi" } })).toBe(false);
    expect(rejects(engine.schema!, { type: "NotAComponent", props: {} })).toBe(true);
  });
});
