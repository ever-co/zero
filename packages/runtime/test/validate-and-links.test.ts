/**
 * The validate gate (§55 step 5, scenario #5) and link integrity (§11, scenario #10).
 *
 * Validate: ungrounded provenance is STRIPPED (omit-or-defer, FR-010); a structurally-invalid plan
 * with no safe template surfaces a typed failure rather than serving raw (FR-009). Links: a dangling
 * link is dropped, never served (FR-019).
 */

import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  enforceLinkIntegrity,
  ManifestResolver,
  ValidationFailedError,
  classifyRequester,
  deriveAudience,
} from "../src/index.js";
// checkFaithfulness + makeValidate are the validate STAGE internals (not re-exported from index).
import { checkFaithfulness, makeValidate } from "../src/pipeline/validate.js";
import type { GroundingSnapshot, RenderPlan } from "../src/index.js";
import { planFor } from "./fakes.js";

const snapshot: GroundingSnapshot = {
  sources: [
    { uri: "datarepo:facts/a.md", kind: "collection" },
    { uri: "datarepo:facts/b.md", kind: "collection" },
  ],
  dataVersion: "dv0",
};

describe("checkFaithfulness (FR-010, omit-or-defer)", () => {
  it("keeps grounded provenance and strips ungrounded claims", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [
        { uri: "datarepo:facts/a.md", kind: "collection" }, // grounded
        { uri: "datarepo:facts/HALLUCINATED.md", kind: "collection" }, // not in snapshot
      ],
      links: [],
    };
    const { plan: kept, strippedClaims } = checkFaithfulness(plan, snapshot);
    expect(strippedClaims).toEqual(["datarepo:facts/HALLUCINATED.md"]);
    expect(kept.provenance.map((p) => p.uri)).toEqual(["datarepo:facts/a.md"]);
  });
});

describe("makeValidate (§55 step 5, scenario #5)", () => {
  it("serves a structurally-valid, fully-grounded plan", async () => {
    const validate = makeValidate({});
    const plan = planFor("ok", [{ uri: "datarepo:facts/a.md", kind: "collection" }]);
    const out = await validate({ raw: new Request("https://x/"), plan, snapshot } as never);
    expect(out.validation).toMatchObject({ ok: true, schemaValid: true, faithful: true, action: "serve" });
  });

  it("marks a plan 'repaired' (not 'serve') when an ungrounded claim was stripped", async () => {
    const validate = makeValidate({});
    const plan = planFor("x", [
      { uri: "datarepo:facts/a.md", kind: "collection" },
      { uri: "datarepo:facts/ghost.md", kind: "collection" },
    ]);
    const out = await validate({ raw: new Request("https://x/"), plan, snapshot } as never);
    expect(out.validation).toMatchObject({ ok: true, faithful: false, action: "repaired" });
    expect(out.validation?.strippedClaims).toEqual(["datarepo:facts/ghost.md"]);
  });

  it("falls back to a safe template when the schema rejects the IR", async () => {
    const schema = z.object({ kind: z.literal("Page") });
    const safe = planFor("safe");
    const validate = makeValidate({ kitSchema: schema, safeTemplate: () => safe });
    const bad = planFor("bad"); // ir is { type:"Page" }, schema wants { kind:"Page" } → invalid
    const out = await validate({ raw: new Request("https://x/"), plan: bad, snapshot } as never);
    expect(out.validation?.action).toBe("fallback-template");
    expect(out.plan).toEqual(safe);
  });

  it("never serves raw: throws ValidationFailedError when invalid AND no safe template (FR-009)", async () => {
    const schema = z.object({ kind: z.literal("Page") });
    const validate = makeValidate({ kitSchema: schema });
    const bad = planFor("bad");
    await expect(
      validate({ raw: new Request("https://x/"), plan: bad, snapshot } as never),
    ).rejects.toBeInstanceOf(ValidationFailedError);
  });

  // A render-kit node Standard Schema (the structural invariant the runtime's DEFAULT_RENDER_KIT_SCHEMA
  // also enforces): a node is an OBJECT carrying a string `type` discriminator. This locks the
  // schema-check seam against the two structural shapes a model must never have served (FR-009): a
  // `type`-less bag and a primitive IR — both rejected; a well-formed node passes.
  const nodeSchema = z.object({ type: z.string().min(1) }).passthrough();

  it("REJECTS a structurally-malformed (type-less) IR when a Standard Schema is supplied", async () => {
    const validate = makeValidate({ kitSchema: nodeSchema });
    const bad: RenderPlan = {
      ir: { props: { label: "x" } }, // a `type`-less bag — not a render-kit node
      provenance: [{ uri: "datarepo:facts/a.md", kind: "collection" }],
      links: [],
    };
    await expect(
      validate({ raw: new Request("https://x/"), plan: bad, snapshot } as never),
    ).rejects.toBeInstanceOf(ValidationFailedError);
  });

  it("REJECTS a primitive IR when a Standard Schema is supplied (never projects raw, FR-009)", async () => {
    const validate = makeValidate({ kitSchema: nodeSchema });
    const bad: RenderPlan = {
      ir: "not-a-render-kit-node", // a primitive string, not a node object
      provenance: [{ uri: "datarepo:facts/a.md", kind: "collection" }],
      links: [],
    };
    await expect(
      validate({ raw: new Request("https://x/"), plan: bad, snapshot } as never),
    ).rejects.toBeInstanceOf(ValidationFailedError);
  });

  it("ACCEPTS a structurally-valid node IR under the supplied Standard Schema → serves", async () => {
    const validate = makeValidate({ kitSchema: nodeSchema });
    // planFor's IR is { type: "Page", props, children } — a well-formed node the schema accepts.
    const good = planFor("ok", [{ uri: "datarepo:facts/a.md", kind: "collection" }]);
    const out = await validate({ raw: new Request("https://x/"), plan: good, snapshot } as never);
    expect(out.validation).toMatchObject({ ok: true, schemaValid: true, faithful: true, action: "serve" });
  });

  it("KEEPS the permissive no-schema path: with NO kit schema, a type-less IR is NOT rejected", async () => {
    // The offline/no-kit seam: when no Standard Schema is injected, a present non-null IR is treated as
    // unverified-but-present (the prior behaviour) so the offline path still serves. This locks that the
    // additive schema wiring did NOT regress the no-schema fallback — the SAME `type`-less IR rejected
    // above passes here precisely because no schema is supplied.
    const validate = makeValidate({}); // no kitSchema
    const typeless: RenderPlan = {
      ir: { props: { label: "x" } }, // structurally the same `type`-less bag rejected above
      provenance: [{ uri: "datarepo:facts/a.md", kind: "collection" }],
      links: [],
    };
    const out = await validate({ raw: new Request("https://x/"), plan: typeless, snapshot } as never);
    expect(out.validation).toMatchObject({ ok: true, schemaValid: true, action: "serve" });
  });
});

describe("enforceLinkIntegrity (§11, scenario #10)", () => {
  const manifest = new ManifestResolver({
    version: "1",
    routes: [
      { pattern: "/jobs", parameterized: false },
      { pattern: "/jobs/:id", parameterized: true },
    ],
  });

  it("keeps a manifest-valid link (concrete and parameterized) and marks it resolved", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [],
      links: [
        { toRoute: "/jobs", resolved: false },
        { toRoute: "/jobs/42", resolved: false },
      ],
    };
    const report = enforceLinkIntegrity(plan, manifest);
    expect(report.resolved.sort()).toEqual(["/jobs", "/jobs/42"]);
    expect(report.dropped).toEqual([]);
    expect(report.plan.links.every((l) => l.resolved)).toBe(true);
  });

  it("DROPS a dangling link — never serves it (FR-019)", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [],
      links: [{ toRoute: "/nope", resolved: false }],
    };
    const report = enforceLinkIntegrity(plan, manifest);
    expect(report.dropped).toEqual(["/nope"]);
    expect(report.plan.links).toEqual([]);
  });

  it("repairs a dangling link to a valid route when a repair hook maps it", () => {
    const plan: RenderPlan = {
      ir: {},
      provenance: [],
      links: [{ toRoute: "/job/42", resolved: false }],
    };
    const report = enforceLinkIntegrity(plan, manifest, (l) => l.toRoute.replace("/job/", "/jobs/"));
    expect(report.resolved).toEqual(["/jobs/42"]);
    expect(report.dropped).toEqual([]);
  });
});

describe("audience classification (FR-003, scenario #7)", () => {
  it("classifies a browser GET as a human → human-html", () => {
    const h = new Headers({ "user-agent": "Mozilla/5.0", accept: "text/html" });
    expect(classifyRequester(h)).toBe("human");
    expect(deriveAudience(h, "human")).toBe("human-html");
  });

  it("classifies a JSON-negotiating agent → agent-json", () => {
    const h = new Headers({ accept: "application/json" });
    expect(classifyRequester(h)).toBe("agent");
    expect(deriveAudience(h, "agent")).toBe("agent-json");
  });

  it("classifies a crawler UA → crawler (indexable shared HTML)", () => {
    const h = new Headers({ "user-agent": "Googlebot/2.1" });
    expect(deriveAudience(h, classifyRequester(h))).toBe("crawler");
  });
});
