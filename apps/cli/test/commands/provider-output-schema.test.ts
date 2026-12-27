/**
 * Provider OUTPUT-SCHEMA validation legs — the `(value) => ({ value })` schema
 * callbacks the CLI threads to the resolved provider on every generate():
 *
 *   - migration-orchestrator's `MIGRATE_OUTPUT_SCHEMA` (distillText / distillSkillPair),
 *   - dev-server's `DEV_OUTPUT_SCHEMA` (renderRoute),
 *   - review-driver's `REVIEW_OUTPUT_SCHEMA` (agentRationale).
 *
 * These callbacks are NOT provider-gated: they execute whenever a conforming provider validates its
 * Output against the schema the pipeline hands it (the contract `@ever-zero/core` schema/standard-schema.ts
 * describes). The deterministic OFFLINE echo agent the other suites use IGNORES `GenOpts`, so it never
 * runs them; here we drive the SAME entry points with `makeSchemaValidatingAgent`, which honors the
 * threaded `providerOptions.outputSchema` exactly like a real provider — validating its produced plan
 * through the callback and surfacing the validated value. Nothing is stubbed: the callbacks run through
 * the real seam the production code threads, and we assert REAL effects on top (the migration still
 * produces facts, the dev server still serves grounded HTML, the review still proposes), plus that the
 * validate leg actually fired against the expected vendor tag.
 *
 * Creds-free: a tmp working dir + the LOCAL git floor + the offline schema-honoring agent. No network,
 * no model key.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { driveMigration } from "../../src/migration-orchestrator.js";
import { startDevServer, renderRoute, type DevServer } from "../../src/dev-server.js";
import { driveReview, observeSignals } from "../../src/review-driver.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { planRoutes } from "../../src/ops/plan.js";
import type { AgentProvider, StandardSchema } from "@ever-zero/core";
import { makeOutput, final } from "@ever-zero/core";
import {
  makeSchemaValidatingAgent,
  makeTmpDir,
  rmTmpDir,
  makeEverRepo,
} from "../fakes.js";

/** A trivial passthrough schema for the plan-less Output the no-plan dev-server case builds. */
const PASSTHROUGH: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "ever-cli-test", validate: (value: unknown) => ({ value }) },
};

describe("migration-orchestrator — MIGRATE_OUTPUT_SCHEMA.validate runs through the threaded seam", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-migschema-");
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "JobsBoard.tsx"),
      [
        `import { createClient } from "contentful";`,
        `interface P { title: string }`,
        `export default function JobsBoard({ title }: P) {`,
        `  const c = createClient({ space: process.env.CONTENTFUL_SPACE_ID });`,
        `  return <h1>{title}</h1>;`,
        `}`,
      ].join("\n"),
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("validates each generate() Output against MIGRATE_OUTPUT_SCHEMA (vendor ever-cli-migrate) and still produces facts", async () => {
    const agent = makeSchemaValidatingAgent();
    const run = await driveMigration({
      cwd: dir,
      agent,
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    // The migration completed with the schema-honoring provider: a markup-free schema + skill pair.
    expect(run.schemas.some((s) => s.name === "JobsBoard")).toBe(true);
    expect(run.skills.length).toBeGreaterThanOrEqual(1);

    // The distill legs each handed MIGRATE_OUTPUT_SCHEMA to generate(); the validate callback ran for
    // every one of them (the vendor proves it was THIS schema, not a stray passthrough).
    expect(agent.validatedVendors.length).toBeGreaterThan(0);
    expect(agent.validatedVendors.every((v) => v === "ever-cli-migrate")).toBe(true);
  });
});

describe("dev-server — DEV_OUTPUT_SCHEMA.validate runs on every rendered route", () => {
  let dir: string;
  let server: DevServer | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-devschema-");
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome home", "utf8");
  });
  afterEach(async () => {
    if (server) await server.close();
    server = null;
    await rmTmpDir(dir);
  });

  it("renderRoute validates its Output against DEV_OUTPUT_SCHEMA (vendor ever-cli-dev) and serves grounded HTML", async () => {
    const agent = makeSchemaValidatingAgent();
    server = await startDevServer({ cwd: dir, agent, port: 0, liveReload: false });
    const res = await fetch(server.url + "/");
    const body = await res.text();
    expect(res.status).toBe(200);
    // the route's real body was grounded into the render (the schema-honoring provider reflects it).
    expect(body).toContain("welcome home");
    // the DEV schema validate callback ran for the rendered route.
    expect(agent.validatedVendors).toContain("ever-cli-dev");
  });

  it("renderRoute falls back to the no-plan <p> when the Output carries no plan (the ternary-else arm)", async () => {
    // A conforming provider whose Output carries NO `plan` (a plan-less render) so renderRoute's
    // `isPlanNodeLike(plan)` guard is false → the `: <p>no plan rendered…</p>` else arm renders. It
    // still HONORS the threaded DEV_OUTPUT_SCHEMA exactly like a real provider (runs the validate
    // callback), proving the else arm is reachable through the real seam, not a stub.
    const validatedVendors: Array<string | null> = [];
    const noPlanAgent: AgentProvider = {
      generate: async (_p, o) => {
        const schema = (o?.providerOptions as { outputSchema?: StandardSchema<unknown> } | undefined)
          ?.outputSchema;
        // a plan-less Output: a valid OutputPayload with NO `plan` field.
        const out = makeOutput({ plan: undefined as never, schema: PASSTHROUGH });
        if (schema?.["~standard"]) {
          validatedVendors.push(schema["~standard"].vendor);
          await schema["~standard"].validate(out);
        }
        return out;
      },
      async *stream() {
        yield final(makeOutput({ plan: undefined as never, schema: PASSTHROUGH }));
      },
    };

    const route = (await planRoutes(dir))[0]!;
    const rendered = await renderRoute(dir, noPlanAgent, route);
    expect(rendered.html).toContain("no plan rendered");
    // and the validate leg still ran for this render.
    expect(validatedVendors).toContain("ever-cli-dev");
  });

  it("readSource returns '' for a route whose source file is absent (the catch arm), serving a shell", async () => {
    // A hand-built planned route pointing at a NON-EXISTENT source file → readSource's readFile throws
    // → the `catch { return "" }` arm runs → the page renders with an empty grounding body (a shell).
    const agent = makeSchemaValidatingAgent();
    const ghostRoute = { route: "/ghost", source: "does-not-exist.md", dir: "content" } as Awaited<
      ReturnType<typeof planRoutes>
    >[number];
    const rendered = await renderRoute(dir, agent, ghostRoute);
    // it produced a valid HTML document despite the missing source (no crash; empty grounding).
    expect(rendered.html).toContain("<!doctype html>");
    expect(rendered.route).toBe("/ghost");
    expect(agent.validatedVendors).toContain("ever-cli-dev");
  });
});

describe("review-driver — REVIEW_OUTPUT_SCHEMA.validate runs when the agent supplies a rationale", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-revschema-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("agentRationale validates its Output against REVIEW_OUTPUT_SCHEMA (vendor ever-cli-review) per proposal", async () => {
    await fs.mkdir(path.join(dir, ".ever", "traffic"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "traffic", "rollup.json"),
      JSON.stringify({ routes: [{ route: "/pricing", share: 0.5 }] }),
      "utf8",
    );
    await fs.mkdir(path.join(dir, ".ever", "evals"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "evals", "scores.json"),
      JSON.stringify({ scores: [{ route: "/pricing", score: 0.6 }] }),
      "utf8",
    );

    const agent = makeSchemaValidatingAgent();
    const run = await driveReview(dir, agent);
    // a real delivery-only proposal was produced, and its rationale note is the provider's text.
    expect(run.proposals.length).toBeGreaterThanOrEqual(1);
    expect(typeof run.proposals[0]!.justification.note).toBe("string");
    // the REVIEW schema validate callback ran for the rationale generate() call.
    expect(agent.validatedVendors).toContain("ever-cli-review");
  });

  it("tolerates a CORRUPT signal .json (readJson's catch returns null) and proposes from the valid sibling", async () => {
    await fs.mkdir(path.join(dir, ".ever", "traffic"), { recursive: true });
    // A corrupt traffic file → readJson's `catch { return null }` (the `doc?.routes ?? []` then yields
    // nothing); a VALID sibling still drives a proposal, proving the corrupt one was skipped not fatal.
    await fs.writeFile(path.join(dir, ".ever", "traffic", "bad.json"), "{ not: valid json ]", "utf8");
    await fs.writeFile(
      path.join(dir, ".ever", "traffic", "good.json"),
      JSON.stringify({ routes: [{ route: "/pricing", share: 0.5 }] }),
      "utf8",
    );
    await fs.mkdir(path.join(dir, ".ever", "evals"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "evals", "scores.json"),
      JSON.stringify({ scores: [{ route: "/pricing", score: 0.6 }] }),
      "utf8",
    );
    const run = await driveReview(dir, makeSchemaValidatingAgent());
    expect(run.proposals.some((p) => p.route === "/pricing")).toBe(true);
  });

  it("a MALFORMED rationale Output (planText's unwrap throws → '' → the `||` fallback note) still proposes", async () => {
    await fs.mkdir(path.join(dir, ".ever", "traffic"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "traffic", "rollup.json"),
      JSON.stringify({ routes: [{ route: "/pricing", share: 0.5 }] }),
      "utf8",
    );
    // a hot route with NO eval score at all → the proposal's `before` justification set is empty, so
    // `minScore([])` returns its `1` floor (the empty-scores arm), AND a NON-branded rationale Output
    // makes `planText`'s `unwrap(out)` throw → the catch returns "" → the `|| fallback` note arm runs.
    const badRationaleAgent: AgentProvider = {
      // an Output whose plan.children is a NON-ITERABLE truthy value → `for (const c of plan.children)`
      // throws a TypeError inside planText's `walk` → the `catch { return "" }` arm runs.
      generate: async (_p, o) => {
        const schema = (o?.providerOptions as { outputSchema?: StandardSchema<unknown> } | undefined)
          ?.outputSchema;
        const bogus = makeOutput({
          plan: { type: "Page", props: {}, children: 5 } as never,
          schema: PASSTHROUGH,
        });
        if (schema?.["~standard"]) await schema["~standard"].validate(bogus);
        return bogus;
      },
      async *stream() {
        yield final(makeOutput({ plan: { type: "Text", props: {} }, schema: PASSTHROUGH }));
      },
    };
    const run = await driveReview(dir, badRationaleAgent);
    expect(run.proposals.length).toBeGreaterThanOrEqual(1);
    const p = run.proposals.find((x) => x.route === "/pricing")!;
    // the deterministic fallback rationale note was used (planText yielded "").
    expect(p.justification.note).toMatch(/delivery-only change/);
  });

  it("parses ALL three eval doc shapes (a {scores:[]} envelope, a bare array, a single object)", async () => {
    // observeSignals evals parsing has a 3-way ternary chain (FR-014): `{scores:[...]}` → those rows;
    // a bare `[...]` → the array IS the rows; a single `{route,score}` object → wrap it in `[doc]`.
    // Each shape lives in its OWN file so all three arms run in one observe pass.
    await fs.mkdir(path.join(dir, ".ever", "evals"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "evals", "a-envelope.json"),
      JSON.stringify({ scores: [{ route: "/x", score: 0.1 }] }),
      "utf8",
    );
    await fs.writeFile(
      path.join(dir, ".ever", "evals", "b-array.json"),
      JSON.stringify([{ route: "/y", score: 0.2 }]),
      "utf8",
    );
    await fs.writeFile(
      path.join(dir, ".ever", "evals", "c-single.json"),
      JSON.stringify({ route: "/z", score: 0.3 }),
      "utf8",
    );
    // a NUMBER doc → not array, not object → the `[]` else arm (no rows added).
    await fs.writeFile(path.join(dir, ".ever", "evals", "d-number.json"), "42", "utf8");

    const signals = await observeSignals(dir);
    const byRoute = new Map(signals.evals.map((e) => [e.route, e.score]));
    expect(byRoute.get("/x")).toBe(0.1); // {scores:[...]} envelope arm
    expect(byRoute.get("/y")).toBe(0.2); // bare-array arm
    expect(byRoute.get("/z")).toBe(0.3); // single-object arm
    expect(signals.evals.length).toBe(3); // the number doc contributed nothing
  });

  it("reads a trace WITHOUT errors/tier (the conditional-spread `{}` arms) — route only", async () => {
    await fs.mkdir(path.join(dir, ".ever", "traces"), { recursive: true });
    // a trace with a route but NO numeric errors/tier → both `typeof … === "number" ? … : {}` arms
    // take the empty-object branch, so the pushed trace carries route only.
    await fs.writeFile(
      path.join(dir, ".ever", "traces", "t.json"),
      JSON.stringify({ route: "/bare" }),
      "utf8",
    );
    const signals = await observeSignals(dir);
    const t = signals.traces.find((x) => x.route === "/bare")!;
    expect(t).toBeTruthy();
    expect(t.errors).toBeUndefined();
    expect(t.tier).toBeUndefined();
  });
});
