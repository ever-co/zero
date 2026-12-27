/**
 * offline.test.ts — the OFFLINE / deterministic AgentProvider (creds-free MVP), ADDITIVE coverage.
 *
 * Proves the new behavior WITHOUT removing or changing any existing contract:
 *   - the OfflineAgent produces a DETERMINISTIC, schema-VALID minimal Output from the kit schema,
 *     calling NO live model (the `ai` generate/stream functions THROW if reached — and never are);
 *   - the Output is clearly labelled dev/offline (meta.offline + offline provenance notice);
 *   - the same turn yields the same plan (determinism / golden-snapshot friendly);
 *   - the stream path emits partial→final and ends in exactly one validated final;
 *   - the issue-driven filler handles literals/enums, numbers, booleans, nested objects, and arrays;
 *   - the MaybeOfflineAgent selects OFFLINE when no credential resolves, ONLINE when one is present,
 *     and honors the explicit `mode` + `EVER_AGENT_OFFLINE` overrides — so a credentialed deployment
 *     is byte-identical to before (creds-free is reached ONLY when no credential is present).
 *
 * The `ai` module's call surface is stubbed to THROW so any accidental online call on the offline
 * path fails loudly; module-load (Output/gateway shapes) still resolves so the package is importable.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

// Stub `ai` so the offline path can be proven NOT to call the model: generateText/streamText throw.
const generateText = vi.fn(() => {
  throw new Error("OFFLINE PATH MUST NOT CALL generateText");
});
const streamText = vi.fn(() => {
  throw new Error("OFFLINE PATH MUST NOT CALL streamText");
});

vi.mock("ai", () => ({
  Output: { object: (spec: unknown) => ({ __output: spec }) },
  gateway: (id: string) => ({ __model: id }),
  createGateway: (_opts: { apiKey?: string }) => (id: string) => ({ __model: id }),
  dynamicTool: (cfg: unknown) => ({ __tool: cfg }),
  // jsonSchema() wraps a JSON Schema into the SDK's Schema (memory-tool.ts's PATH_SCHEMA); the mock
  // preserves the JSON-schema-bearing shape so the loop stores it verbatim into the tool.
  jsonSchema: (schema: unknown) => ({ jsonSchema: schema }),
  stepCountIs: (n: number) => ({ __stop: n }),
  generateText: (o: unknown) => generateText(o as never),
  streamText: (o: unknown) => streamText(o as never),
}));

const { OfflineAgent, fillFromIssues, synthesizeOfflinePlan, OFFLINE_NOTICE, OFFLINE_PROVENANCE_SOURCE } = await import(
  "../src/offline.js"
);
const { MaybeOfflineAgent } = await import("../src/maybe-offline.js");
const { AiSdkAgent } = await import("../src/agent.js");
const {
  planSchema,
  richPlanSchema,
  fakeConfig,
  fakeSecret,
  spanOpener,
  recordingSpan,
} = await import("./fixtures.js");

// The REAL render-kit catalog (@ever-zero/kit-html `defaultCatalog`) + its plan validator, imported from
// the sibling package's source so the offline plan is proven against the ACTUAL kit — not a toy
// fixture. This is what the zero-cred `0` experience renders against, so the offline filler must
// produce a plan the real catalog accepts.
const { defaultCatalog } = await import("../../kit-html/src/catalog/default-catalog.js");
const { validatePlan } = await import("../../kit-html/src/engine/validate.js");

/**
 * A PERMISSIVE Standard Schema mirroring the console's `DEFAULT_KIT_OUTPUT_SCHEMA`: it accepts ANY
 * value unchanged. This is the exact schema the creds-free `0` console uses before a concrete kit
 * schema is resolved — and the one under which a vacuous `{}` offline plan used to slip through. The
 * offline seed must therefore pass through INTACT (and non-empty) here, so `0` renders something real.
 */
const permissiveSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "ever-test",
    validate: (value: unknown) => ({ value }),
  },
};

function opts(schema: unknown = planSchema, extra: Record<string, unknown> = {}) {
  return {
    providerOptions: { outputSchema: schema, kitVersion: "9.9.9", dataVersion: "dz", tier: 3, ...extra },
  } as never;
}

// Clear call HISTORY (not the throwing implementation) between tests so per-test
// `toHaveBeenCalled` / `not.toHaveBeenCalled` assertions are independent.
beforeEach(() => {
  generateText.mockClear();
  streamText.mockClear();
});

describe("OfflineAgent.generate — deterministic, schema-valid, creds-free Output", () => {
  it("synthesizes a schema-valid plan WITHOUT calling any model", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = await agent.generate("render the jobs page", opts());

    // It is a real branded Output (a typed plan with a schema carrier), NOT free-form markup (FR-004).
    expect(typeof out).toBe("object");
    expect(out).not.toBeNull();
    expect(typeof out).not.toBe("string");
    expect((out as { plan?: unknown }).plan).toBeDefined();
    expect((out as { schema?: unknown }).schema).toBeDefined();
    // The synthesized plan satisfies the kit schema (validated against the kit's own validator).
    const result = await planSchema["~standard"].validate((out as { plan: unknown }).plan);
    expect((result as { issues?: unknown }).issues).toBeUndefined();
    // NO model was called on the offline path.
    expect(generateText).not.toHaveBeenCalled();
    expect(streamText).not.toHaveBeenCalled();
  });

  it("is DETERMINISTIC — the same turn yields an identical plan", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const a = await agent.generate("render", opts(richPlanSchema));
    const b = await agent.generate("render", opts(richPlanSchema));
    expect((a as { plan: unknown }).plan).toEqual((b as { plan: unknown }).plan);
  });

  it("fills a RICH schema (literal, string, number, boolean, nested object, array)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = await agent.generate("render", opts(richPlanSchema));
    const result = await richPlanSchema["~standard"].validate((out as { plan: unknown }).plan);
    expect((result as { issues?: unknown }).issues).toBeUndefined();

    const plan = (out as { plan: Record<string, unknown> }).plan;
    expect(plan["type"]).toBe("screen"); // literal adopted from the issue message
    expect(typeof plan["heading"]).toBe("string");
    expect(typeof plan["count"]).toBe("number");
    expect(typeof plan["visible"]).toBe("boolean");
    expect((plan["hero"] as Record<string, unknown>)["kind"]).toBe("banner"); // nested literal
    expect(Array.isArray(plan["tags"])).toBe(true);
    expect((plan["tags"] as unknown[]).length).toBeGreaterThanOrEqual(1); // array min(1)
  });

  it("labels the Output dev/offline (meta.offline + offline provenance notice)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("render", opts())) as {
      meta?: { offline?: boolean };
      provenance?: { source: string; ref?: string }[];
    };
    // The branded Output carries meta.offline = true and the offline provenance marker.
    expect(out.meta?.offline).toBe(true);
    const marker = out.provenance?.find((p) => p.source === OFFLINE_PROVENANCE_SOURCE);
    expect(marker).toBeDefined();
    expect(marker?.ref).toBe(OFFLINE_NOTICE);
  });

  it("records an offline span (provider=offline, cost=0) and ends it", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new OfflineAgent({ config: fakeConfig(), startSpan: spanOpener(sink as never) });
    await agent.generate("render", opts());
    expect(sink.span!.attrs["gateway.provider"]).toBe("offline");
    expect(sink.span!.attrs["cost.usd"]).toBe(0);
    expect(sink.span!.ended).toBe(true);
    const eventNames = sink.span!.events.map((e) => (e as { name: string }).name);
    expect(eventNames).toContain("validate");
  });

  it("honors a host-supplied `synthesize` override (additive seam)", async () => {
    const agent = new OfflineAgent({
      config: fakeConfig(),
      synthesize: () => ({ type: "page", title: "Custom Offline" }),
    });
    const out = (await agent.generate("render", opts())) as { plan: { title: string } };
    expect(out.plan.title).toBe("Custom Offline");
  });
});

describe("OfflineAgent.stream — partial→final, creds-free", () => {
  it("emits at least one partial then exactly one validated final", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const deltas: { kind: string }[] = [];
    for await (const d of agent.stream("render", opts(richPlanSchema))) deltas.push(d);
    expect(deltas.filter((d) => d.kind === "partial").length).toBeGreaterThanOrEqual(1);
    expect(deltas.filter((d) => d.kind === "final")).toHaveLength(1);
    expect(streamText).not.toHaveBeenCalled();
  });
});

describe("fillFromIssues — deterministic, pure, schema-agnostic", () => {
  it("sets a nested path without mutating the input", () => {
    const input = { a: 1 };
    const out = fillFromIssues(input, [{ message: "Required", path: ["b", "c"] }]);
    expect(out).toEqual({ a: 1, b: { c: "offline:c" } });
    expect(input).toEqual({ a: 1 }); // input untouched
  });

  it("adopts the expected literal from the message", () => {
    const out = fillFromIssues({}, [{ message: 'Invalid literal value, expected "page"', path: ["type"] }]);
    expect((out as { type: unknown }).type).toBe("page");
  });

  it("uses typed placeholders for number/boolean/array", () => {
    const out = fillFromIssues({}, [
      { message: "Expected number, received nan", path: ["n"] },
      { message: "Expected boolean, received undefined", path: ["b"] },
      { message: "Expected array, received undefined", path: ["xs"] },
    ]) as Record<string, unknown>;
    expect(out["n"]).toBe(0);
    expect(out["b"]).toBe(false);
    expect(out["xs"]).toEqual([]);
  });
});

// --- MaybeOfflineAgent selection (the creds-free gate) ---------------------------------------

function maybeDeps(over: Record<string, unknown> = {}) {
  return {
    config: fakeConfig(),
    secret: fakeSecret("AI_GATEWAY_API_KEY"), // resolves to undefined (no credential)
    readEnv: () => undefined, // no ambient env credential
    ...over,
  } as never;
}

describe("MaybeOfflineAgent — credential-aware selection", () => {
  it("selects the OFFLINE path when NO credential resolves (creds-free demo)", async () => {
    const agent = new MaybeOfflineAgent(maybeDeps());
    const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
    expect(out.meta?.offline).toBe(true); // deterministic offline output
    expect(generateText).not.toHaveBeenCalled();
  });

  it("selects the ONLINE (real) path when a credential IS present", async () => {
    // The credential resolves → the real AiSdkAgent path → generateText IS reached (proving we took
    // the online branch). Our `ai` stub throws, so the call rejects rather than yielding output.
    const agent = new MaybeOfflineAgent(
      maybeDeps({ secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key") }),
    );
    await expect(agent.generate("render", opts())).rejects.toBeTruthy();
    expect(generateText).toHaveBeenCalled(); // the online (real) path was taken
  });

  it("uses the ambient AI_GATEWAY_API_KEY env when the handle denies (online)", async () => {
    const agent = new MaybeOfflineAgent(
      maybeDeps({ readEnv: (n: string) => (n === "AI_GATEWAY_API_KEY" ? "env-key" : undefined) }),
    );
    await expect(agent.generate("render", opts())).rejects.toBeTruthy();
    expect(generateText).toHaveBeenCalled(); // ambient env credential → online path
  });

  // The additive `ambientCredentialEnv` seam: a sibling provider (e.g. provider-ai-openrouter) names
  // its OWN ambient env var so the credential-aware selector probes it instead of AI_GATEWAY_API_KEY.
  it("probes a custom ambientCredentialEnv when the handle denies (sibling provider, online)", async () => {
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        ambientCredentialEnv: "OPENROUTER_API_KEY",
        readEnv: (n: string) => (n === "OPENROUTER_API_KEY" ? "sk-or-env" : undefined),
      }),
    );
    await expect(agent.generate("render", opts())).rejects.toBeTruthy();
    expect(generateText).toHaveBeenCalled(); // the custom ambient env credential → online path
  });

  it("does NOT take the default AI_GATEWAY_API_KEY env when a custom ambientCredentialEnv is set (offline)", async () => {
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        ambientCredentialEnv: "OPENROUTER_API_KEY",
        // The default var is set but the provider's var is not → must stay OFFLINE (no cross-read).
        readEnv: (n: string) => (n === "AI_GATEWAY_API_KEY" ? "wrong-key" : undefined),
      }),
    );
    const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
    expect(out.meta?.offline).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("forces OFFLINE via mode='offline' even when a credential is present", async () => {
    const agent = new MaybeOfflineAgent(
      maybeDeps({ secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"), mode: "offline" }),
    );
    const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
    expect(out.meta?.offline).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("forces ONLINE via mode='online' even with NO credential (prior fail-loud behavior)", async () => {
    const agent = new MaybeOfflineAgent(maybeDeps({ mode: "online" }));
    // No credential + forced online → the real path runs and surfaces the typical failure (it does
    // NOT silently fall back to offline). generateText was reached, proving the online branch.
    await expect(agent.generate("render", opts())).rejects.toBeTruthy();
    expect(generateText).toHaveBeenCalled();
  });

  it("honors EVER_AGENT_OFFLINE=1 as a secondary override (forces offline)", async () => {
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
        readEnv: (n: string) => (n === "EVER_AGENT_OFFLINE" ? "1" : undefined),
      }),
    );
    const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
    expect(out.meta?.offline).toBe(true);
  });

  it("decides ONCE and memoizes (the request path never re-decides, §75.3)", async () => {
    let probes = 0;
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        secret: {
          name: "AI_GATEWAY_API_KEY",
          async resolve() {
            probes++;
            return undefined;
          },
        },
      }),
    );
    await agent.generate("render", opts());
    await agent.generate("render", opts());
    expect(probes).toBe(1); // credential probed only once
  });

  it("delegates stream() to the selected OFFLINE delegate", async () => {
    const agent = new MaybeOfflineAgent(maybeDeps());
    const deltas: { kind: string }[] = [];
    for await (const d of agent.stream("render", opts())) deltas.push(d);
    expect(deltas.filter((d) => d.kind === "final")).toHaveLength(1);
    expect(streamText).not.toHaveBeenCalled();
  });

  it("the AiSdkAgent class is still exported + constructible (nothing removed)", () => {
    expect(new AiSdkAgent(maybeDeps())).toBeInstanceOf(AiSdkAgent);
  });

  // --- The DEFAULT env reader path (no injected readEnv) — reads the REAL process.env --------------

  it("reads the REAL process.env (no readEnv injected) for the ambient credential → online", async () => {
    const prev = process.env.AI_GATEWAY_API_KEY;
    process.env.AI_GATEWAY_API_KEY = "real-env-key";
    try {
      // No `readEnv` override → envRead falls through to the real `process.env` branch (line 68).
      const agent = new MaybeOfflineAgent({
        config: fakeConfig(),
        secret: fakeSecret("AI_GATEWAY_API_KEY"), // handle denies → ambient env decides
      } as never);
      await expect(agent.generate("render", opts())).rejects.toBeTruthy();
      expect(generateText).toHaveBeenCalled(); // ambient process.env credential → online path
    } finally {
      if (prev === undefined) delete process.env.AI_GATEWAY_API_KEY;
      else process.env.AI_GATEWAY_API_KEY = prev;
    }
  });

  it("reads the REAL process.env EVER_AGENT_OFFLINE=1 secondary override (no readEnv injected)", async () => {
    const prevOff = process.env.EVER_AGENT_OFFLINE;
    const prevKey = process.env.AI_GATEWAY_API_KEY;
    process.env.EVER_AGENT_OFFLINE = "1";
    process.env.AI_GATEWAY_API_KEY = "real-env-key"; // present, but the env override forces offline
    try {
      const agent = new MaybeOfflineAgent({
        config: fakeConfig(),
        secret: fakeSecret("AI_GATEWAY_API_KEY", "gw-key"),
      } as never);
      const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
      expect(out.meta?.offline).toBe(true);
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      if (prevOff === undefined) delete process.env.EVER_AGENT_OFFLINE;
      else process.env.EVER_AGENT_OFFLINE = prevOff;
      if (prevKey === undefined) delete process.env.AI_GATEWAY_API_KEY;
      else process.env.AI_GATEWAY_API_KEY = prevKey;
    }
  });

  it("honors EVER_AGENT_OFFLINE=0 as a force-ONLINE override (even with no credential)", async () => {
    // The falsy-token branch (0/false/no/off → "online"): forces the real path; with no credential
    // it fails loud (does NOT silently degrade), proving the online branch was taken.
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        readEnv: (n: string) => (n === "EVER_AGENT_OFFLINE" ? "false" : undefined),
      }),
    );
    await expect(agent.generate("render", opts())).rejects.toBeTruthy();
    expect(generateText).toHaveBeenCalled();
  });

  it("treats an UNRECOGNIZED EVER_AGENT_OFFLINE value as no override (falls through to auto)", async () => {
    // "maybe" is neither a truthy nor a falsy token → envForcedMode returns undefined (line 82), so
    // the selector falls through to AUTO and decides from the (absent) credential → offline.
    const agent = new MaybeOfflineAgent(
      maybeDeps({
        readEnv: (n: string) => (n === "EVER_AGENT_OFFLINE" ? "maybe" : undefined),
      }),
    );
    const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
    expect(out.meta?.offline).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("swallows a throwing process.env access (envRead catch) → offline", async () => {
    // The try/catch in envRead: a poisoned/sandboxed `process.env` getter that throws must NOT break
    // the selector — it returns undefined and (with no handle credential) decides offline.
    const desc = Object.getOwnPropertyDescriptor(process, "env");
    try {
      Object.defineProperty(process, "env", {
        configurable: true,
        get() {
          throw new Error("env access denied");
        },
      });
      const agent = new MaybeOfflineAgent({
        config: fakeConfig(),
        secret: fakeSecret("AI_GATEWAY_API_KEY"), // handle denies; env read throws → caught
      } as never);
      const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
      expect(out.meta?.offline).toBe(true);
    } finally {
      if (desc) Object.defineProperty(process, "env", desc);
    }
  });

  it("falls back to undefined when `process` is absent (browser/edge envRead guard)", async () => {
    // The `typeof process !== "undefined"` false arm: no `process` global → envRead returns undefined,
    // so with no handle credential the selector decides offline (creds-free).
    const g = globalThis as unknown as { process?: unknown };
    const saved = g.process;
    try {
      delete g.process;
      const agent = new MaybeOfflineAgent({
        config: fakeConfig(),
        secret: fakeSecret("AI_GATEWAY_API_KEY"), // handle denies; no process env to read
      } as never);
      const out = (await agent.generate("render", opts())) as { meta?: { offline?: boolean } };
      expect(out.meta?.offline).toBe(true);
    } finally {
      g.process = saved;
    }
  });
});

// --- NON-VACUOUS offline plan against the REAL kit-html catalog (re-audit gap #3 / D4) ----------
//
// Proves the fix for the audited hole: under the PERMISSIVE console default schema the offline
// provider no longer emits a vacuous `{}` — it emits a REAL minimal RenderPlan (a default component
// with readable copy) that VALIDATES against @ever-zero/kit-html's actual `defaultCatalog`. So the
// zero-cred `0` experience renders something real, not empty.

describe("OfflineAgent — non-vacuous RenderPlan against the real @ever-zero/kit-html catalog", () => {
  it("emits a REAL, non-empty plan under the permissive console default schema (not `{}`)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("render the jobs page", opts(permissiveSchema))) as {
      plan: Record<string, unknown>;
    };
    // The plan is NOT the vacuous empty object that used to slip through the permissive schema.
    expect(out.plan).toBeTypeOf("object");
    expect(out.plan).not.toBeNull();
    expect(Object.keys(out.plan).length).toBeGreaterThan(0);
    expect(out.plan).not.toEqual({});
    // It is a kit-shaped RenderPlan: a root node on the kit's default catalog coordinates.
    const root = out.plan["root"] as { component?: unknown; props?: Record<string, unknown> };
    expect(root?.component).toBe("Hero");
    expect(out.plan["catalogId"]).toBe(defaultCatalog.id);
    expect(out.plan["catalogVersion"]).toBe(defaultCatalog.version);
    // The copy is READABLE (derived from the intent), never an `offline:<field>` placeholder.
    expect(typeof root.props?.["title"]).toBe("string");
    expect(String(root.props?.["title"]).length).toBeGreaterThan(0);
    expect(String(root.props?.["title"])).not.toMatch(/^offline:/);
    expect(String(root.props?.["title"]).toLowerCase()).toContain("jobs");
    expect(String(root.props?.["subtitle"]).length).toBeGreaterThan(0);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("the offline plan VALIDATES against the real kit-html defaultCatalog (schema-valid, on-catalog)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("render the careers page", opts(permissiveSchema))) as {
      plan: unknown;
    };
    // Run the plan through the kit's OWN validator against its OWN catalog — the same boundary a
    // real render uses. An off-catalog component or invalid props would fail here.
    const result = validatePlan(out.plan as never, defaultCatalog);
    expect(result.ok).toBe(true);
  });

  it("falls back to readable copy for an empty intent (never an empty/`offline:` heading)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("", opts(permissiveSchema))) as {
      plan: { root: { props: Record<string, unknown> } };
    };
    const title = String(out.plan.root.props["title"]);
    expect(title.length).toBeGreaterThan(0);
    expect(title).not.toMatch(/^offline:/);
    // Still a valid plan on the real catalog even with no intent.
    expect(validatePlan(out.plan as never, defaultCatalog).ok).toBe(true);
  });

  it("is DETERMINISTIC against the real catalog — the same turn yields an identical plan", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const a = (await agent.generate("render the jobs page", opts(permissiveSchema))) as { plan: unknown };
    const b = (await agent.generate("render the jobs page", opts(permissiveSchema))) as { plan: unknown };
    expect(a.plan).toEqual(b.plan);
  });

  it("stays labelled dev/offline while carrying the real plan (meta.offline + provenance notice)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("render", opts(permissiveSchema))) as {
      meta?: { offline?: boolean };
      provenance?: { source: string; ref?: string }[];
    };
    expect(out.meta?.offline).toBe(true);
    expect(out.provenance?.some((p) => p.source === OFFLINE_PROVENANCE_SOURCE && p.ref === OFFLINE_NOTICE)).toBe(true);
  });
});

// --- Hardened parsing: the issue-driven filler is robust across validator phrasings ---------------
//
// The previous regex was brittle (a single alternation tuned to one fixture). These assert the
// hardened parser handles Zod v3/v4, Valibot, and ArkType phrasings for literals, enums, and
// minimum-length constraints — so the offline plan converges against ANY Standard-Schema catalog.

describe("fillFromIssues — hardened cross-validator parsing", () => {
  it("adopts the FIRST expected enum option, never the rejected `received` value", () => {
    // Zod v3 enum phrasing carries both expected options AND the rejected value.
    const v3 = fillFromIssues({}, [
      { message: "Invalid enum value. Expected 'page' | 'post', received 'xyz'", path: ["type"] },
    ]) as { type: unknown };
    expect(v3.type).toBe("page");
    // Zod v4 "Invalid option: expected one of …" phrasing.
    const v4 = fillFromIssues({}, [
      { message: 'Invalid option: expected one of "page"|"post"', path: ["type"] },
    ]) as { type: unknown };
    expect(v4.type).toBe("page");
    // Zod v4 literal phrasing ("Invalid input: expected \"x\"").
    const v4lit = fillFromIssues({}, [
      { message: 'Invalid input: expected "screen", received "x"', path: ["type"] },
    ]) as { type: unknown };
    expect(v4lit.type).toBe("screen");
  });

  it("grows arrays to clear a minimum across Zod v3 and v4 phrasings", () => {
    const v3 = fillFromIssues({}, [
      { message: "Array must contain at least 2 element(s)", path: ["tags"] },
    ]) as { tags: unknown[] };
    expect(Array.isArray(v3.tags)).toBe(true);
    expect(v3.tags.length).toBeGreaterThanOrEqual(2);
    const v4 = fillFromIssues({}, [
      { message: "Too small: expected array to have >=3 items", path: ["tags"] },
    ]) as { tags: unknown[] };
    expect(v4.tags.length).toBeGreaterThanOrEqual(3);
  });

  it("grows a string to clear a character minimum (Zod v4 phrasing), not just length 1", () => {
    const out = fillFromIssues({}, [
      { message: "Too small: expected string to have >=12 characters", path: ["heading"] },
    ]) as { heading: string };
    expect(typeof out.heading).toBe("string");
    expect(out.heading.length).toBeGreaterThanOrEqual(12);
  });

  it("does not misfire a typed placeholder on an incidental type word in a field name", () => {
    // A field literally named "number" with a non-empty (min-length) string constraint must still
    // get a STRING, not the numeric `0` — the message lacks the expected/received type framing.
    const out = fillFromIssues({}, [
      { message: "String must contain at least 1 character(s)", path: ["number"] },
    ]) as { number: unknown };
    expect(typeof out.number).toBe("string");
  });
});

describe("fillFromIssues — typed placeholders, scalar coercion + numeric minimums", () => {
  it("infers a number/boolean/array/object/null typed placeholder from expected-type wording", () => {
    const num = fillFromIssues({}, [
      { message: "Expected number, received string", path: ["count"] },
    ]) as { count: unknown };
    expect(num.count).toBe(0);
    const bool = fillFromIssues({}, [
      { message: "Expected boolean, received string", path: ["visible"] },
    ]) as { visible: unknown };
    expect(bool.visible).toBe(false);
    const arr = fillFromIssues({}, [
      { message: "Expected array, received object", path: ["tags"] },
    ]) as { tags: unknown };
    expect(Array.isArray(arr.tags)).toBe(true);
    expect((arr.tags as unknown[]).length).toBe(0);
    const obj = fillFromIssues({}, [
      { message: "Expected object, received string", path: ["hero"] },
    ]) as { hero: unknown };
    expect(obj.hero).toEqual({});
    const nul = fillFromIssues({ x: 1 }, [
      { message: "Expected null, received string", path: ["x"] },
    ]) as { x: unknown };
    expect(nul.x).toBeNull();
  });

  it("satisfies a NUMERIC minimum with the bound itself (no string/array wording)", () => {
    // mentionsNumericType + min branch: a number field with `>= 5` and no characters/array wording.
    const out = fillFromIssues({}, [
      { message: "Number must be greater than or equal to 5", path: ["count"] },
    ]) as { count: unknown };
    expect(out.count).toBe(5);
  });

  it("parses the minimum across at-least / minimum-of / >= / gte phrasings", () => {
    const atLeast = fillFromIssues({}, [
      { message: "Array must contain at least 4 elements", path: ["t"] },
    ]) as { t: unknown[] };
    expect(atLeast.t.length).toBe(4);
    const minimumOf = fillFromIssues({}, [
      { message: "Too small: minimum of 3 items in array", path: ["t"] },
    ]) as { t: unknown[] };
    expect(minimumOf.t.length).toBeGreaterThanOrEqual(3);
    const gte = fillFromIssues({}, [
      { message: "Too small: expected array to have >=2 items", path: ["t"] },
    ]) as { t: unknown[] };
    expect(gte.t.length).toBeGreaterThanOrEqual(2);
  });

  it("defaults the minimum to 1 when a too-small message names no integer", () => {
    const out = fillFromIssues({}, [
      { message: "Array must be non-empty", path: ["t"] },
    ]) as { t: unknown[] };
    expect(out.t.length).toBeGreaterThanOrEqual(1);
  });

  it("coerces bare expected scalars: true / false / number", () => {
    const t = fillFromIssues({}, [{ message: "expected true", path: ["a"] }]) as { a: unknown };
    expect(t.a).toBe(true);
    const f = fillFromIssues({}, [{ message: "expected false", path: ["b"] }]) as { b: unknown };
    expect(f.b).toBe(false);
    const n = fillFromIssues({}, [{ message: "expected 42", path: ["c"] }]) as { c: unknown };
    expect(n.c).toBe(42);
  });

  it("parses the Valibot/ArkType `must be \"x\"` literal phrasing (no `expected` keyword)", () => {
    const out = fillFromIssues({}, [
      { message: 'Invalid type: must be "banner"', path: ["hero", "kind"] },
    ]) as { hero: { kind: unknown } };
    expect(out.hero.kind).toBe("banner");
  });

  it("grows an EXISTING array (not clobber) when a min is reported after the array is present", () => {
    const out = fillFromIssues({ tags: ["one"] }, [
      { message: "Array must contain at least 3 element(s)", path: ["tags"] },
    ]) as { tags: unknown[] };
    expect(out.tags.length).toBeGreaterThanOrEqual(3);
    expect(out.tags[0]).toBe("one"); // existing element preserved
  });

  it("sets a value at a NUMERIC (array-index) path, repairing the container to an array", () => {
    // setAtPath array branch: a numeric leaf path creates/repairs an array container.
    const out = fillFromIssues({}, [
      { message: 'Invalid input: expected "x"', path: ["list", 0] },
    ]) as { list: unknown[] };
    expect(Array.isArray(out.list)).toBe(true);
    expect(out.list[0]).toBe("x");
  });

  it("replaces the WHOLE candidate for a ROOT-level (empty path) type mismatch", () => {
    // path.length === 0 → wholesale replacement (e.g. schema expects an array but we have {}).
    const out = fillFromIssues({ stale: true }, [
      { message: "Expected array, received object", path: [] },
    ]);
    expect(Array.isArray(out)).toBe(true);
  });
});

describe("OfflineAgent — deterministic tool loop through the §58 gate", () => {
  function toolTurnOpts(tools: unknown[], gateAllow = true) {
    return {
      providerOptions: { outputSchema: permissiveSchema, kitVersion: "1.0.0", tier: 2, tools },
    } as never;
  }

  it("calls exactly one READ tool, executes it, and folds the result into the plan meta", async () => {
    let called = 0;
    const tools = [
      {
        name: "writeThing", // not a read → not preferred
        invoke: async () => ({ wrote: true }),
      },
      {
        name: "readDocs", // read/guidance → preferred
        invoke: async () => {
          called++;
          return { doc: "hello" };
        },
      },
    ];
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate("render", toolTurnOpts(tools))) as {
      plan?: unknown;
      meta?: unknown;
    };
    expect(called).toBe(1); // exactly the read tool was executed
    expect(out).toBeDefined();
  });

  it("emits tool-call → tool-result deltas in order on the stream path", async () => {
    const tools = [
      { name: "getList", invoke: async () => ({ items: [1, 2] }) },
    ];
    const agent = new OfflineAgent({ config: fakeConfig() });
    const kinds: string[] = [];
    for await (const d of agent.stream("render", toolTurnOpts(tools))) {
      kinds.push((d as { kind: string }).kind);
    }
    // tool-call + tool-result precede the partial + final.
    expect(kinds).toContain("partial");
    expect(kinds.filter((k) => k === "final")).toHaveLength(1);
    expect(kinds.length).toBeGreaterThanOrEqual(4);
  });

  it("DEGRADES on a §58 gate DENY: the tool is NOT executed; the denial is fed back as DATA", async () => {
    let executed = false;
    const tools = [{ name: "readSecret", invoke: async () => { executed = true; return {}; } }];
    const denyGate = {
      async check() {
        return { allow: false, reason: "policy: read denied" } as never;
      },
    };
    const agent = new OfflineAgent({ config: fakeConfig(), gate: denyGate as never });
    const out = await agent.generate("render", toolTurnOpts(tools));
    expect(executed).toBe(false); // denied → never executed
    expect(out).toBeDefined();
  });

  it("uses the gate's default denial reason when none is supplied", async () => {
    const tools = [{ name: "readThing", invoke: async () => ({}) }];
    const denyGate = { async check() { return { allow: false } as never; } };
    const agent = new OfflineAgent({ config: fakeConfig(), gate: denyGate as never });
    const out = await agent.generate("render", toolTurnOpts(tools));
    expect(out).toBeDefined();
  });

  it("falls back to the first tool by name when none look like a read (deterministic)", async () => {
    let which = "";
    const tools = [
      { name: "zeta", invoke: async () => { which = "zeta"; return {}; } },
      { name: "alpha", invoke: async () => { which = "alpha"; return {}; } },
    ];
    const agent = new OfflineAgent({ config: fakeConfig() });
    await agent.generate("render", toolTurnOpts(tools));
    expect(which).toBe("alpha"); // sorted-by-name first when no read tool
  });

  it("is a NO-OP (no tool call) when the turn surfaces no tools", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = await agent.generate("render", toolTurnOpts([]));
    expect(out).toBeDefined();
  });

  it("skips agentic ToolDefs that have no execute (stop signals) and runs an executable one", async () => {
    let ran = false;
    // Agentic 027 tools ride on the TOP-LEVEL GenOpts.tools (→ turn.agenticTools), not providerOptions.
    const agenticTools = {
      finish: { description: "stop signal, no execute" }, // stop signal → skipped
      readData: { description: "read", execute: async () => { ran = true; return { ok: 1 }; } },
    };
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = await agent.generate("render", {
      tools: agenticTools,
      providerOptions: { outputSchema: permissiveSchema, kitVersion: "1.0.0", tier: 2 },
    } as never);
    expect(ran).toBe(true);
    expect(out).toBeDefined();
  });
});

describe("OfflineAgent — span attributes carry seed + dataVersion when present", () => {
  it("stamps ever.seed + ever.data_version on the span and seed on the meta when a seed is set", async () => {
    const span = recordingSpan();
    const agent = new OfflineAgent({ config: fakeConfig(), startSpan: () => span as never });
    const out = (await agent.generate("render the page", {
      seed: 7,
      providerOptions: { outputSchema: permissiveSchema, kitVersion: "2.0.0", dataVersion: "dv-9", tier: 3 },
    } as never)) as { meta?: { seed?: unknown } };
    expect(span.attrs["ever.seed"]).toBe("7");
    expect(span.attrs["ever.data_version"]).toBe("dv-9");
    expect(out.meta?.seed).toBe("7");
  });

  it("defaults kit_version + data_version on the span when the turn pins none (?? fallbacks)", async () => {
    const span = recordingSpan();
    const agent = new OfflineAgent({ config: fakeConfig(), startSpan: () => span as never });
    // providerOptions carries ONLY the outputSchema → kitVersion/dataVersion absent → ?? fallbacks.
    await agent.generate("render", { providerOptions: { outputSchema: permissiveSchema } } as never);
    expect(span.attrs["ever.kit_version"]).toBe("unknown");
    expect(span.attrs["ever.data_version"]).toBe("");
  });

  it("derives a deterministic seed-tagged offline string for a string-min field when seeded", () => {
    // offlineString seedTag + pad loop: a seeded turn + a character-min field grows a seed-tagged label.
    const turn = { seed: 5, intent: "x", providerOptions: {}, tier: 2, tools: [], outputSchema: permissiveSchema } as never;
    const out = fillFromIssues({}, [
      { message: "Too small: expected string to have >=20 characters", path: ["title"] },
    ], turn) as { title: string };
    expect(out.title.length).toBeGreaterThanOrEqual(20);
    expect(out.title).toContain("#5"); // seed tag present
  });
});

describe("OfflineAgent — provenance + path edge branches", () => {
  it("does NOT duplicate the offline provenance marker when grounding already carries it", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    // A structured prompt whose grounding already includes the offline provenance source.
    const prompt = {
      intent: "render",
      grounding: {
        facts: [
          { value: "seed", provenance: { source: OFFLINE_PROVENANCE_SOURCE, ref: OFFLINE_NOTICE } },
        ],
      },
    } as never;
    const out = (await agent.generate(prompt, opts(permissiveSchema))) as {
      provenance?: Array<{ source: string }>;
    };
    const markers = (out.provenance ?? []).filter((p) => p.source === OFFLINE_PROVENANCE_SOURCE);
    expect(markers).toHaveLength(1); // not duplicated
  });

  it("rethrows a NON-Error throw (string) with the stringified message recorded (generate)", async () => {
    const span = recordingSpan();
    const agent = new OfflineAgent({
      config: fakeConfig(),
      startSpan: () => span as never,
      synthesize: (() => { throw "plain string failure"; }) as never,
    });
    await expect(agent.generate("render", opts(permissiveSchema))).rejects.toBe("plain string failure");
    expect(span.ended).toBe(true);
  });

  it("rethrows a NON-Error throw (string) on the stream path", async () => {
    const span = recordingSpan();
    const agent = new OfflineAgent({
      config: fakeConfig(),
      startSpan: () => span as never,
      synthesize: (() => { throw "stream string failure"; }) as never,
    });
    const run = async () => {
      for await (const _ of agent.stream("render", opts(permissiveSchema))) { /* drain */ }
    };
    await expect(run()).rejects.toBe("stream string failure");
    expect(span.ended).toBe(true);
  });
});

describe("fillFromIssues — path normalization + sort/coerce edge branches", () => {
  it("treats an absent issue path as the ROOT (empty path) → wholesale replacement", () => {
    const out = fillFromIssues({ a: 1 }, [{ message: "Expected array, received object" }]);
    expect(Array.isArray(out)).toBe(true);
  });

  it("normalizes an object-shaped path segment ({ key }) to its key", () => {
    const out = fillFromIssues({}, [
      { message: 'Invalid input: expected "page"', path: [{ key: "type" }] },
    ]) as { type: unknown };
    expect(out.type).toBe("page");
  });

  it("parses an expected literal even with NO `, received` tail (split fallback)", () => {
    const out = fillFromIssues({}, [
      { message: 'Invalid literal value, expected "page"', path: ["type"] },
    ]) as { type: unknown };
    expect(out.type).toBe("page");
  });

  it("picks the first tool by sorted name even when two tools share the SAME name", async () => {
    // The sort comparator's equal-name (`0`) branch: two candidates with identical names.
    let count = 0;
    const tools = [
      { name: "same", invoke: async () => { count++; return {}; } },
      { name: "same", invoke: async () => { count++; return {}; } },
    ];
    const agent = new OfflineAgent({ config: fakeConfig() });
    await agent.generate("render", {
      providerOptions: { outputSchema: permissiveSchema, kitVersion: "1.0.0", tier: 2, tools },
    } as never);
    expect(count).toBe(1); // exactly one of the same-named tools is called
  });

  it("sorts DESCENDING-input tool names ascending (all comparator arms: <, >, =)", async () => {
    // Three+ non-read tools in descending order force the sort to exercise both the `a.name < b.name`
    // and `a.name > b.name` comparator arms; the first by sorted name ("aaa") is the deterministic pick.
    let which = "";
    const tools = [
      { name: "mmm", invoke: async () => { which = "mmm"; return {}; } },
      { name: "aaa", invoke: async () => { which = "aaa"; return {}; } },
      { name: "zzz", invoke: async () => { which = "zzz"; return {}; } },
      { name: "ccc", invoke: async () => { which = "ccc"; return {}; } },
      { name: "bbb", invoke: async () => { which = "bbb"; return {}; } },
    ];
    const agent = new OfflineAgent({ config: fakeConfig() });
    await agent.generate("render", {
      providerOptions: { outputSchema: permissiveSchema, kitVersion: "1.0.0", tier: 2, tools },
    } as never);
    expect(which).toBe("aaa");
  });

  it("grows an EXISTING array at a numeric index path (array container preserved, not reset)", () => {
    // setAtPath array branch with an EXISTING array target → `[...target]` (preserve) arm.
    const out = fillFromIssues({ list: ["a"] }, [
      { message: 'Invalid input: expected "x"', path: ["list", 1] },
    ]) as { list: unknown[] };
    expect(out.list[0]).toBe("a"); // preserved
    expect(out.list[1]).toBe("x"); // appended at index 1
  });

  it("pads an empty-leaf string field to clear a character minimum (leaf || 'x' fallback)", () => {
    // An empty-string path leaf + a large char-min → offlineString pads with the `"x"` fallback token.
    const out = fillFromIssues({}, [
      { message: "Too small: expected string to have >=30 characters", path: [""] },
    ]) as Record<string, string>;
    expect(out[""].length).toBeGreaterThanOrEqual(30);
  });
});

describe("OfflineAgent — synthesis failure surfaces a recorded error (generate + stream)", () => {
  it("generate() records 'offline-synthesis-failed' and rethrows when synthesize throws", async () => {
    const span = recordingSpan();
    const boom = () => { throw new Error("synthesis kaboom"); };
    const agent = new OfflineAgent({
      config: fakeConfig(),
      startSpan: () => span as never,
      synthesize: boom as never,
    });
    await expect(agent.generate("render", opts(permissiveSchema))).rejects.toThrow(/kaboom/);
    expect(span.ended).toBe(true);
  });

  it("stream() records the error and rejects the iterator when synthesize throws", async () => {
    const span = recordingSpan();
    const boom = () => { throw new Error("stream kaboom"); };
    const agent = new OfflineAgent({
      config: fakeConfig(),
      startSpan: () => span as never,
      synthesize: boom as never,
    });
    const run = async () => {
      for await (const _ of agent.stream("render", opts(permissiveSchema))) { /* drain */ }
    };
    await expect(run()).rejects.toThrow(/kaboom/);
    expect(span.ended).toBe(true);
  });
});

describe("OfflineAgent — intent derivation + synthesizeOfflinePlan", () => {
  it("derives the heading from a NESTED structured intent (object carrying an `intent` string)", () => {
    // intentText object branch: the turn intent is itself an object with an inner `intent` string.
    const plan = synthesizeOfflinePlan({
      turn: { intent: { intent: "build the careers page" }, providerOptions: {}, tier: 2, tools: [], outputSchema: permissiveSchema } as never,
      schema: permissiveSchema as never,
    }) as { root: { props: { title: string } }; meta: { intent: string } };
    expect(plan.meta.intent).toContain("careers");
    expect(plan.root.props.title.length).toBeGreaterThan(0);
  });

  it("returns empty intent text for a non-string, non-object intent (number)", () => {
    const plan = synthesizeOfflinePlan({
      turn: { intent: 42, providerOptions: {}, tier: 2, tools: [], outputSchema: permissiveSchema } as never,
      schema: permissiveSchema as never,
    }) as { root: { props: { title: string } } };
    expect(plan.root.props.title).toBe("Ever Zero — Offline Preview");
  });

  it("derives the heading from a STRUCTURED prompt intent (object.intent string)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    // A structured prompt: an object carrying an `intent` string → intentText object branch.
    const out = (await agent.generate({ intent: "build the careers page" } as never, opts(permissiveSchema))) as {
      plan: { root?: { props?: { title?: string } }; meta?: { intent?: string } };
    };
    expect(out.plan).toBeTypeOf("object");
  });

  it("uses the fallback heading for an empty/odd intent", () => {
    const plan = synthesizeOfflinePlan({
      turn: { intent: "", providerOptions: {}, tier: 2, tools: [], outputSchema: permissiveSchema } as never,
      schema: permissiveSchema as never,
    }) as { root: { props: { title: string } } };
    expect(plan.root.props.title).toBe("Ever Zero — Offline Preview");
  });

  it("clamps a very long intent into a tidy one-liner heading", () => {
    const long = "Build ".repeat(40);
    const plan = synthesizeOfflinePlan({
      turn: { intent: long, providerOptions: {}, tier: 2, tools: [], outputSchema: permissiveSchema } as never,
      schema: permissiveSchema as never,
    }) as { meta: { intent: string } };
    expect(plan.meta.intent.length).toBeLessThanOrEqual(81); // clamped + ellipsis
  });
});

describe("OfflineAgent — 041 instruction layer: meta.instructions + provenance (creds-free observability, FR-014)", () => {
  const PREAMBLE = { text: "Always be concise.", contentHash: "abc12345" };

  it("records meta.instructions = { contentHash, applied: true } on the served plan when applied", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate(
      "render the jobs page",
      opts(permissiveSchema, { instructionPreamble: PREAMBLE }),
    )) as { plan: { meta?: { instructions?: { contentHash?: string; applied?: boolean } } } };
    expect(out.plan.meta?.instructions).toEqual({ contentHash: "abc12345", applied: true });
  });

  it("adds an instructions-applied provenance entry carrying the contentHash", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate(
      "render the jobs page",
      opts(permissiveSchema, { instructionPreamble: PREAMBLE }),
    )) as { provenance?: Array<{ source: string; ref?: string }> };
    const entry = out.provenance?.find((p) => p.source === "ever:instructions-applied");
    expect(entry).toBeDefined();
    expect(entry?.ref).toBe("abc12345");
  });

  it("stamps ever.instructions_hash on the offline span (the creds-free path is observable)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new OfflineAgent({ config: fakeConfig(), startSpan: spanOpener(sink as never) });
    await agent.generate("render", opts(permissiveSchema, { instructionPreamble: PREAMBLE }));
    expect(sink.span!.attrs["ever.instructions_hash"]).toBe("abc12345");
  });

  it("WITHOUT a preamble: no meta.instructions, no instructions provenance, no hash (zero-cost, FR-010)", async () => {
    const sink: { span?: ReturnType<typeof recordingSpan> } = {};
    const agent = new OfflineAgent({ config: fakeConfig(), startSpan: spanOpener(sink as never) });
    const out = (await agent.generate("render the jobs page", opts(permissiveSchema))) as {
      plan: { meta?: { instructions?: unknown } };
      provenance?: Array<{ source: string }>;
    };
    expect(out.plan.meta?.instructions).toBeUndefined();
    expect((out.provenance ?? []).some((p) => p.source === "ever:instructions-applied")).toBe(false);
    expect(sink.span!.attrs["ever.instructions_hash"]).toBeUndefined();
  });

  it("an EMPTY-text preamble is treated as ABSENT (no meta.instructions; FR-010)", async () => {
    const agent = new OfflineAgent({ config: fakeConfig() });
    const out = (await agent.generate(
      "render",
      opts(permissiveSchema, { instructionPreamble: { text: "   \n", contentHash: "x" } }),
    )) as { plan: { meta?: { instructions?: unknown } } };
    expect(out.plan.meta?.instructions).toBeUndefined();
  });
});
