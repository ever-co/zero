/**
 * `KitHtmlRenderEngine` — the Layer-1 RenderEngine (catalog + JSON IR + stream/validate/project).
 *
 * Feature 004-render-ir. Implements the engine contract from
 * docs/specs/004-render-ir/contracts/render-engine.contract.ts: validate / stream / repairOrFallback /
 * project. Layer 1 owns the IR + catalog; Layer 2 (the {@link KitHtmlRenderer}) lowers the one IR
 * to the HTML hydration target. Keeping them separate lets the same plan target a different
 * renderer without touching the core (FR-007, FR-008, FR-015).
 *
 * This engine binds to a single catalog (the kit's catalog). It is the default impl behind
 * `RenderEngineRef` — see ../plugin for the registration.
 */

import type { RenderEngine as CoreRenderEngine } from "@ever-zero/plugin";
import type {
  StandardSchema,
  StandardSchemaIssue,
  StandardSchemaResult,
} from "@ever-zero/core";
import type { Audience, AudienceProjection, UIPlan } from "../ir/ir-types.js";
import { isOnCatalog, type Catalog } from "../catalog/catalog.js";
import { project } from "./project.js";
import { repairOrFallback } from "./repair.js";
import { streamPlan } from "./stream.js";
import { validatePlan, validatePlanAsync, type ValidationResult } from "./validate.js";

/** The Layer-1 engine contract this kit fills (token: RenderEngineRef). */
export interface KitRenderEngine {
  readonly token: "RenderEngineRef";
  /** The catalog this engine validates/projects against. */
  readonly catalog: Catalog;
  /** Validate an IR plan; off-catalog nodes are rejected (FR-004). */
  validate(plan: UIPlan): ValidationResult;
  /** Async validation (awaits async prop refinements). */
  validateAsync(plan: UIPlan): Promise<ValidationResult>;
  /** Incrementally parse a streaming plan, healing partials (FR-006). */
  stream(chunks: AsyncIterable<unknown>): AsyncIterable<UIPlan>;
  /** Repair an invalid plan or fall back to a safe template (FR-005). */
  repairOrFallback(plan: UIPlan): UIPlan;
  /** Project one validated plan to an audience surface (FR-012). */
  project(plan: UIPlan, audience: Audience): AudienceProjection;
}

/** Construct the default kit-html render engine bound to `catalog`. */
export function createRenderEngine(catalog: Catalog): KitRenderEngine {
  return {
    token: "RenderEngineRef",
    catalog,
    validate(plan: UIPlan): ValidationResult {
      return validatePlan(plan, catalog);
    },
    validateAsync(plan: UIPlan): Promise<ValidationResult> {
      return validatePlanAsync(plan, catalog);
    },
    stream(chunks: AsyncIterable<unknown>): AsyncIterable<UIPlan> {
      return streamPlan(chunks, catalog);
    },
    repairOrFallback(plan: UIPlan): UIPlan {
      return repairOrFallback(plan, catalog);
    },
    project(plan: UIPlan, audience: Audience): AudienceProjection {
      return project(plan, audience);
    },
  };
}

/**
 * Build the kit's OWN Standard Schema for its valid IR (feature-004), so the engine can advertise
 * it on `RenderEngine.schema` and the runtime PREFERS it over its conservative default at the
 * validate gate (§13, §55 step 5, FR-009; P3 core-renderschema). This validates the loose-core IR
 * the runtime threads — a json-render `PlanNode` tree (`{ type, props?, children? }`, the same shape
 * `RenderPlan.ir` carries and `DEFAULT_RENDER_KIT_SCHEMA` checks) — but STRICTLY RICHER than the
 * default: a node's `type` MUST be a MEMBER of THIS catalog (an off-catalog node the default would
 * wave through is rejected here). `children`, when present, must be an array of valid nodes (checked
 * recursively). This is a REAL schema derived from the catalog's actual component set — not
 * fabricated; it is the per-catalog tightening the missing seam was about.
 *
 * Hand-rolled as a `StandardSchemaV1` (the `~standard.validate` contract) rather than via a Zod tree
 * so it reads the catalog membership directly through {@link isOnCatalog} (which honours the catalog's
 * null-prototype maps — `{ type: "toString" }` is correctly off-catalog) with no extra dependency.
 * Prop schemas live per-component on the catalog (`ComponentDef.props`) and are enforced by the kit's
 * own {@link KitRenderEngine.validate} walk; this gate-facing schema asserts the STRUCTURAL +
 * membership invariant the runtime's IR-validation stage needs, mirroring the default's scope.
 */
export function createCatalogIrSchema(catalog: Catalog): StandardSchema<unknown> {
  function check(node: unknown, path: ReadonlyArray<PropertyKey>): StandardSchemaIssue[] {
    if (typeof node !== "object" || node === null || Array.isArray(node)) {
      return [{ message: "IR node must be an object", path: [...path] }];
    }
    const type = (node as { type?: unknown }).type;
    if (typeof type !== "string" || type.length === 0) {
      return [{ message: "IR node must carry a non-empty string `type`", path: [...path, "type"] }];
    }
    if (!isOnCatalog(catalog, type)) {
      return [
        {
          message: `component "${type}" is not in catalog "${catalog.id}"`,
          path: [...path, "type"],
        },
      ];
    }
    const children = (node as { children?: unknown }).children;
    if (children === undefined) return [];
    if (!Array.isArray(children)) {
      return [{ message: "IR node `children` must be an array", path: [...path, "children"] }];
    }
    const issues: StandardSchemaIssue[] = [];
    children.forEach((child, i) => {
      issues.push(...check(child, [...path, "children", i]));
    });
    return issues;
  }

  return {
    "~standard": {
      version: 1,
      vendor: "ever-kit-html",
      validate(value: unknown): StandardSchemaResult<unknown> {
        const issues = check(value, []);
        return issues.length === 0 ? { value } : { issues };
      },
    },
  };
}

/**
 * Adapter to @ever-zero/core's loose `RenderEngine` capability (the `RenderEngineRef` token target,
 * which exposes a single optional `render(ir, opts)` plus an optional `schema`). We satisfy `render`
 * by validating the IR and projecting to the requested audience (default human-html), and ADVERTISE
 * the kit's own catalog Standard Schema on `schema` so the runtime validates IR against THIS kit's
 * per-catalog schema rather than its conservative default (P3 core-renderschema). This is the value
 * bound under the provider token; the richer {@link KitRenderEngine} surface above is what the kit's
 * own code uses.
 */
export function asCoreRenderEngine(catalog: Catalog): CoreRenderEngine {
  const engine = createRenderEngine(catalog);
  return {
    schema: createCatalogIrSchema(catalog),
    render(ir: unknown, opts?: unknown): AudienceProjection {
      const audience = readAudience(opts);
      const plan = ir as UIPlan;
      const result = engine.validate(plan);
      const safe = result.ok ? plan : engine.repairOrFallback(plan);
      return engine.project(safe, audience);
    },
  };
}

/** Read an optional `{ audience }` from the loosely-typed core `render(ir, opts)` call. */
function readAudience(opts: unknown): Audience {
  const a = (opts as { audience?: unknown } | undefined)?.audience;
  return a === "agent-json" || a === "agent-markdown" || a === "human-html"
    ? a
    : "human-html";
}
