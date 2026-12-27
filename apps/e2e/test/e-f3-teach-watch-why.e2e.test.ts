/**
 * E-F3 · WHOLE-PRODUCT e2e: TEACH → PERSIST → WATCH (re-render) → WHY, joined.
 *
 * Today these `0` verbs are unit-tested in isolation (the journal store, the projection, the git
 * data-plane, the watcher, the provenance reader each have their own tests). NOTHING drives the FULL
 * teaching loop a real operator runs across separate processes:
 *
 *   1. `0 fact "<claim>"` — the resolved AgentProvider renders the intent, the projection lowers it to
 *      a `content/<slug>.md` FACT file, and the LOCAL git data-plane commits it as ONE reviewable
 *      commit (a real 40-char sha + a real diff); one ordered teaching-journal entry is appended.
 *   2. `0 watch` — the REAL `fs.watch` loop renders every route once (so the new fact's route exists +
 *      a render trace is written), then a CHANGE to that fact debounces into ONE re-render pass that
 *      BUMPS THE EPOCH (the same `generate()` seam `0 dev` drives).
 *   3. `0 why <url>` — a SEPARATE read-only pass resolves the URL's provenance from the on-disk trace
 *      log (`.ever/traces/`), bucketing the grounding sources into the fact the render drew on.
 *
 * OFFLINE FLOOR (the CI default, always runs): the deterministic in-package OFFLINE AgentProvider — no
 * model, no network, no credential — so the whole loop is reproducible in CI (Principle 8 / §75.3).
 *
 * GATED REAL-MODEL variant (`it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`): the SAME loop driven by the
 * REAL `@ever-zero/provider-ai-sdk` AgentProvider through the Vercel AI Gateway — proving the teach→render
 * projection works against a live model, not only the floor. Green-skips creds-free.
 *
 * Import note: the `0` verb internals (offline floor, projection, git bridge, journal, watcher,
 * provenance) live in `ever-zero-cli`, whose package barrel re-exports the Ink/oclif console launcher
 * (a TTY vendor NOT in this package's dependency tree). We therefore import the specific, vendor-light
 * `ever-zero-cli` SOURCE modules by relative path — each depends only on @ever-zero/core/@ever-zero/runtime/node/yaml
 * (all resolvable from the CLI package), exactly the modules the `0 fact`/`0 watch`/`0 why` verbs use.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- `0`'s teaching/watch/why internals (vendor-light CLI source modules; see import note above) ---
import { makeOfflineAgent } from "../../cli/src/offline-agent.js";
import { projectTeaching } from "../../cli/src/projection.js";
import { LocalGitProvider } from "../../cli/src/git-bridge.js";
import { TeachingJournalStore } from "../../cli/src/journal.js";
import { startWatch } from "../../cli/src/watcher.js";
import { explainUrl } from "../../cli/src/provenance.js";
import type { AgentProvider } from "@ever-zero/core";

// --- The gated live agent (real provider-ai-sdk over the AI Gateway) ---
import { hasCred } from "./live-creds.js";
// The canonical live-agent construction + throttle resilience (the SAME helpers the ever-zero-cli LIVE
// suite uses): `makeLiveAgent` builds the real AiSdkAgent bound to AI_GATEWAY_API_KEY; `withKitSchema`
// forces the real Zod plan schema onto every generate() the dev render path makes; `runLive` retries
// transient gateway service-unavailability (free-tier 429 / rate-limit / overload) and SKIPS — never
// FAILS — when the gateway is unavailable, so a real-model flake never reds the creds-free suite.
import { makeLiveAgent, withKitSchema, runLive } from "../../cli/test/live/agent.js";

const HEX40 = /^[0-9a-f]{40}$/;
const AUTHOR = { name: "Ever Zero E2E", email: "e2e@zero.ever.co" } as const;
/** A fixed clock so the projection section heading + journal entry are deterministic. */
const AT = "2026-06-11T00:00:00.000Z";

/** The route a `content/<slug>.md` fact maps to (mirrors ops/plan `fileToRoute`). */
function routeForFactFile(factPath: string): string {
  return "/" + factPath.replace(/^content\//, "").replace(/\.md$/, "");
}

/**
 * Run the production `0 fact` chain with a given AgentProvider: render the intent → project to a
 * content FACT file → commit through the LOCAL git data-plane → append one ordered journal entry.
 * Returns the real commit sha/diff, the projected files, and the journal entry — exactly the artifacts
 * the verb surfaces.
 */
async function teachFact(cwd: string, agent: AgentProvider, intent: string) {
  const out = await agent.generate({ intent: { verb: "fact", text: intent, destination: "content" } });
  const files = projectTeaching("content", "fact", intent, out, AT);
  const { commit, diff } = await new LocalGitProvider(cwd).commitProjection(
    files,
    `teach(fact): ${intent}`,
    AUTHOR,
  );
  const journal = new TeachingJournalStore(cwd);
  const entry = await journal.append({
    verb: "fact",
    intent,
    destination: "content",
    at: AT,
    commit,
    files: files.map((f) => f.path),
  } as never);
  return { out, files, commit, diff, entry, journal };
}

describe("E-F3 · teach → persist → watch (re-render) → why", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef3-"));
  });
  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  it("OFFLINE FLOOR: `0 fact` commits a real fact, `0 watch` re-renders + bumps the epoch, `0 why` reads the provenance back", async () => {
    const agent = makeOfflineAgent();
    const intent = "We ship to 23 countries.";

    // 1 · `0 fact` — real model→projection→commit (the OFFLINE floor renders deterministically).
    const taught = await teachFact(cwd, agent, intent);
    expect(taught.commit).toMatch(HEX40); // a REAL git commit sha, never a placeholder
    expect(taught.files.map((f) => f.path)).toEqual(["content/we-ship-to-23-countries.md"]);
    expect(taught.diff).toContain("23 countries"); // the committed diff carries the taught fact
    expect(taught.entry.index).toBe(0); // exactly one ordered journal entry appended

    // The committed fact file exists on disk and carries the provenance section heading.
    const factPath = taught.files[0]!.path;
    const factBody = await fs.readFile(path.join(cwd, factPath), "utf8");
    expect(factBody).toMatch(/## fact — \d{4}-\d{2}-\d{2}T/);
    const url = routeForFactFile(factPath); // "/we-ship-to-23-countries"

    // 2 · `0 watch` — the REAL fs.watch loop renders every route once (initial epoch = 1), watching
    // the data-repo roots. The taught fact is now a served route, and a render trace was written.
    let observedEpoch = 0;
    const watch = await startWatch({
      cwd,
      agent,
      debounceMs: 20,
      onRegenerate: (_routes, epoch) => {
        observedEpoch = epoch;
      },
    });
    try {
      expect(watch.epoch()).toBe(1); // the initial render counts as pass #1
      expect(watch.watching).toContain("content"); // the content root is being watched
      expect(watch.routes.map((r) => r.route)).toContain(url); // the taught fact became a route

      // A CHANGE to the fact (teach a correction onto the SAME topic file) → a debounced re-render pass
      // that BUMPS THE EPOCH. We drive the deterministic `regenerate()` path (the same path a debounced
      // fs.watch change triggers) so the assertion is bounded, never a fixed sleep.
      await fs.appendFile(path.join(cwd, factPath), "\n## fact — 2026-06-11T01:00:00.000Z\n\nNow 24 countries.\n", "utf8");
      const newEpoch = await watch.regenerate();
      expect(newEpoch).toBe(2); // the change re-rendered → epoch bumped 1 → 2
      expect(observedEpoch).toBe(2); // the onRegenerate callback observed the bump
    } finally {
      await watch.close();
    }

    // 3 · `0 why <url>` — a SEPARATE read-only pass resolves the URL's provenance from the on-disk
    // trace log. The render drew on the taught fact file, so it surfaces as a grounded FACT source.
    const prov = await explainUrl(cwd, url);
    expect(prov.found).toBe(true);
    expect(prov.readOnly).toBe(true);
    expect(prov.url).toBe(url);
    expect(prov.facts.some((f) => f.includes("we-ship-to-23-countries.md"))).toBe(true);
    expect(prov.tier).toBe("TemplateFill"); // the offline dev render tier recorded in the trace
    expect(prov.triple.dataVersion).toMatch(/^sha256:[0-9a-f]{16}$/); // the content-hash data version
  }, 60_000);

  it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))(
    "LIVE (gated): the REAL-MODEL projection variant — `0 fact` through the provider-ai-sdk agent over the AI Gateway, then the SAME watch→why mechanics",
    async (testCtx) =>
      // `runLive` retries TRANSIENT gateway unavailability (free-tier 429 / rate-limit / overload) with
      // backoff, and SKIPS — never FAILS — if it stays unavailable; any non-availability error still
      // FAILS, so a real regression is never masked. This is the SAME resilience the ever-zero-cli LIVE suite uses.
      runLive(
        testCtx,
        async () => {
          // The REAL AiSdkAgent bound to AI_GATEWAY_API_KEY + a cheap model (the production construction the
          // kernel would assemble), wrapped so every generate() carries the real Zod plan schema the AI SDK's
          // structured-output path REQUIRES (`0 fact`/the dev render thread a `~standard` passthrough;
          // `withKitSchema(force:true)` replaces it). The SAME real provider the L5 fact live test drives.
          const liveAgent: AgentProvider = withKitSchema(makeLiveAgent(), { force: true });

          const intent = "Ever Zero ships to 23 countries.";

          // 1 · `0 fact` through the LIVE model — the gated REAL-MODEL PROJECTION (the one thing this variant
          // exists to prove): a real 40-char sha lands and the committed content file carries the LIVE MODEL's
          // projected prose (not the offline echo). Exactly ONE live model call keeps it tiny + bounded so a
          // throttled gateway reaches `runLive`'s skip well inside the timeout.
          const taught = await teachFact(cwd, liveAgent, intent);
          expect(taught.commit).toMatch(HEX40);
          const factPath = taught.files.find((f) => f.path.startsWith("content/"))!.path;
          const url = routeForFactFile(factPath);
          const factBody = await fs.readFile(path.join(cwd, factPath), "utf8");
          const projected = (factBody.split(/## fact — /)[1] ?? "").split("\n").slice(1).join("\n").trim();
          expect(projected.length).toBeGreaterThan(0); // the live model wrote a real, non-empty fact body

          // 2 · `0 watch` → re-render → epoch bump, and 3 · `0 why` → provenance read-back run on the OFFLINE
          // floor: the re-render/epoch/provenance MECHANICS are provider-agnostic (already proven live-free in
          // the floor test), so we don't burn extra throttled live calls re-rendering them here. What this
          // variant uniquely proves is that the COMMITTED fact came from the real model — and that the watch
          // loop then serves + traces THAT live-authored fact end-to-end.
          const watch = await startWatch({ cwd, agent: makeOfflineAgent(), debounceMs: 20 });
          try {
            expect(watch.epoch()).toBe(1);
            const served = watch.routes.find((r) => r.route === url);
            expect(served).toBeTruthy();
            expect(served!.html).toContain('<main id="ever-root">'); // a real rendered HTML document
            expect(served!.html).toContain(`data-route="${url}"`); // it served the live-authored fact's route
            const newEpoch = await watch.regenerate();
            expect(newEpoch).toBe(2); // a re-render bumped the epoch
          } finally {
            await watch.close();
          }

          // `0 why <url>` reads the provenance back — the trace records the live-authored fact as a grounded
          // source + the content-hash data version (provenance, not invention).
          const prov = await explainUrl(cwd, url);
          expect(prov.found).toBe(true);
          expect(prov.facts.some((f) => f.includes(path.basename(factPath)))).toBe(true);
        },
        // 3 attempts keeps the worst-case backoff budget (≈ 0.75s + 1.5s ≈ 2.25s of sleeps) plus the live
        // model calls comfortably under the test timeout, so a sustained throttle SKIPS (never times out).
        3,
      ),
    180_000,
  );
});
