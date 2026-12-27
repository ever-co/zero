/**
 * The render ENGINE's advertised Standard Schema drives the validate gate (§13, §55 step 5, FR-009).
 *
 * P3 core-renderschema: `RenderEngine.schema` (the OPTIONAL `StandardSchemaV1` a resolved engine MAY
 * advertise for its valid IR) is PREFERRED by `createRuntime` over its conservative
 * DEFAULT_RENDER_KIT_SCHEMA. These tests assemble a REAL runtime (createRuntime().handle()) and prove,
 * through the public request path, that:
 *   - an engine advertising a `schema` makes the runtime validate IR against THAT schema — a
 *     malformed-FOR-THAT-SCHEMA IR is rejected with the validation-failed 502 (never served raw), even
 *     though the same IR is structurally fine for the runtime default; and
 *   - an engine WITHOUT a `schema` still uses the default (the same IR serves a 200) — no regression.
 *
 * The schema is a HAND-WRITTEN Standard Schema fake (no validator library): it accepts only an IR
 * object whose `type === "Allowed"`. That is strictly NARROWER than the default (which accepts any
 * non-empty string `type`), so the control case isolates the engine schema as the cause of rejection.
 */

import { describe, it, expect } from "vitest";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { createRuntime } from "../src/index.js";
import type { RouteManifest } from "../src/index.js";
import { makeProviders, makeFakeAgent, makeFakeRender, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/**
 * A hand-written Standard Schema: the IR is VALID iff it is an object whose `type` is exactly
 * "Allowed". Anything else surfaces an `issues` array (the Standard-Schema failure shape), so the
 * runtime's `schemaCheck` rejects it. NARROWER than DEFAULT_RENDER_KIT_SCHEMA (which accepts any
 * non-empty string `type`), so a `{ type: "Rejected" }` IR passes the default but fails THIS schema.
 */
const onlyAllowedTypeSchema: StandardSchemaV1<unknown> = {
  "~standard": {
    version: 1,
    vendor: "test-fake",
    validate(value: unknown): StandardSchemaV1.Result<unknown> {
      const type =
        typeof value === "object" && value !== null
          ? (value as { type?: unknown }).type
          : undefined;
      return type === "Allowed"
        ? { value }
        : { issues: [{ message: 'IR.type must be "Allowed"', path: ["type"] }] };
    },
  },
};

/** An IR object whose `type` the fake schema ACCEPTS (and the default also accepts). */
function allowedPlan() {
  return {
    ir: { type: "Allowed", props: { label: "ok" }, children: [] },
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" as const }],
    links: [],
  };
}

/**
 * An IR object whose `type` the fake schema REJECTS — but which is STRUCTURALLY well-formed (an
 * object with a non-empty string `type`), so the runtime DEFAULT_RENDER_KIT_SCHEMA accepts it. This
 * is the IR that isolates the engine schema: the default serves it, the engine schema rejects it.
 */
function rejectedByEnginePlan() {
  return {
    ir: { type: "Rejected", props: { label: "x" }, children: [] },
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" as const }],
    links: [],
  };
}

describe("RenderEngine.schema preference at the validate gate (P3 core-renderschema)", () => {
  it("serves a 200 when the engine advertises a schema the generated IR SATISFIES", async () => {
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: allowedPlan() }),
      render: { ...makeFakeRender(), schema: onlyAllowedTypeSchema },
    });
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    await res.text();
  });

  it("REJECTS with a 502 when the engine's schema refuses the generated IR (never serves raw, FR-009)", async () => {
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: rejectedByEnginePlan() }),
      render: { ...makeFakeRender(), schema: onlyAllowedTypeSchema },
    });
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    // validation-failed → 502 (errors.ts ERROR_STATUS), tagged via the x-ever-error header.
    expect(res.status).toBe(502);
    expect(res.headers.get("x-ever-error")).toBe("validation-failed");
  });

  it("uses the DEFAULT schema (200) when the engine advertises NONE — the SAME IR the engine schema rejected", async () => {
    // No `schema` on the engine → the runtime keeps its conservative DEFAULT_RENDER_KIT_SCHEMA, which
    // accepts any object with a non-empty string `type`. So `{ type: "Rejected" }` — rejected above by
    // the engine schema — now SERVES. This is the control proving (a) no regression on the no-schema
    // path, and (b) the engine schema was specifically what caused the 502 above.
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: rejectedByEnginePlan() }),
      render: makeFakeRender(), // advertises no `schema`
    });
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    await res.text();
  });

  it("an explicit config.validate.kitSchema is OVERRIDDEN by the engine's advertised schema (precedence)", async () => {
    // Precedence is engine.schema ?? config.validate.kitSchema ?? DEFAULT. Here the deployer injects a
    // permissive `config.validate.kitSchema` (accepts the structural node), but the ENGINE advertises
    // the stricter `onlyAllowedTypeSchema` — so the engine's schema WINS and the `{ type: "Rejected" }`
    // IR is still rejected (502), proving the engine sits ABOVE config in the precedence chain.
    const permissiveNodeSchema: StandardSchemaV1<unknown> = {
      "~standard": {
        version: 1,
        vendor: "test-fake-permissive",
        validate(value: unknown): StandardSchemaV1.Result<unknown> {
          const ok =
            typeof value === "object" &&
            value !== null &&
            typeof (value as { type?: unknown }).type === "string";
          return ok ? { value } : { issues: [{ message: "not a node", path: [] }] };
        },
      },
    };
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: rejectedByEnginePlan() }),
      render: { ...makeFakeRender(), schema: onlyAllowedTypeSchema },
    });
    const runtime = createRuntime(providers, {
      manifest,
      validate: { kitSchema: permissiveNodeSchema },
    });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(502);
    expect(res.headers.get("x-ever-error")).toBe("validation-failed");
  });
});
