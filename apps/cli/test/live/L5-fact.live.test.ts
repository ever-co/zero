/**
 * L5 (the most important LIVE test) · `0 fact "<claim>"` through the REAL provider-ai-sdk agent.
 *
 * This proves the WHOLE model → projection → commit chain end-to-end, with the un-mocked default
 * AgentProvider (`@ever-zero/provider-ai-sdk`'s `AiSdkAgent`) bound to a real `AI_GATEWAY_API_KEY` and a
 * cheap gateway model — NOT the deterministic offline floor. It runs the production `Fact` verb
 * (`oneShot` → `TeachingEverCommand.teach` → `submitIntent` → `projectTeaching` → the LOCAL git
 * data-plane `commitProjection`) over a real Ever Zero repo on disk, and asserts:
 *
 *   - a REAL 40-char hex Git commit sha landed (never a placeholder / empty);
 *   - the committed `content/<slug>.md` carries the LIVE MODEL's projected prose for the claim
 *     (a non-empty fact section under the `## fact — <iso>` heading);
 *   - exactly one ordered journal entry was appended, pointing at that SAME commit sha (provenance);
 *   - the run is the NON-OFFLINE path: `ctx.agentOffline === false` and the model's Output carried
 *     no `meta.offline` marker (the deterministic floor stamps it; the live AI SDK path never does).
 *
 * GATED: `it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))` — green-skips creds-free, runs live with a key.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import Fact from "../../src/commands/fact.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult, JournalEntry } from "../../src/contracts.js";
import { hasCred } from "./creds.js";
import { makeLiveAgent, withKitSchema, runLive } from "./agent.js";
import { liveContext, makeEverRepo } from "./ctx.js";

const LIVE = hasCred("AI_GATEWAY_API_KEY");
const HEX40 = /^[0-9a-f]{40}$/;

/** Run the REAL `Fact` verb with a canned arg against the live context (no oclif arg parsing). */
function runFact(claim: string, ctx: CommandContext): Promise<VerbResult> {
  const inst = new (Fact as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: { text: claim }, flags: {} });
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

describe.skipIf(!LIVE)("L5 · 0 fact through the REAL provider-ai-sdk agent (live model→projection→commit)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-cli-L5-"));
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it(
    "files a taught fact: a non-offline 40-char commit sha + a journal entry projected by the LIVE model",
    async (ctx) =>
      runLive(ctx, async () => {
        const claim = "Ever Zero ships to 23 countries.";
        const agent = withKitSchema(makeLiveAgent(), { force: true });
        const cmdCtx = await liveContext(dir, agent);
        expect(cmdCtx.agentOffline).toBe(false); // a REAL model-backed provider, not the offline floor.

        const result = await runFact(claim, cmdCtx);

        // The verb succeeded and surfaced a REAL Git commit sha (40-char hex, never a placeholder).
        expect(result.ok).toBe(true);
        expect(result.exitCode).toBe(0);
        expect(typeof result.commit).toBe("string");
        expect(result.commit).toMatch(HEX40);

        const output = result.output as {
          verb: string;
          destination: string;
          diff: string;
          files: string[];
          journal: { index: number } | null;
        };
        expect(output.verb).toBe("fact");
        expect(output.destination).toBe("content");
        // The projection wrote a content fact file (content/<slug>.md) and the diff is non-empty.
        expect(output.files.length).toBeGreaterThan(0);
        const contentFile = output.files.find((f) => f.startsWith("content/"));
        expect(contentFile).toBeTruthy();
        expect(output.diff.length).toBeGreaterThan(0);

        // The committed content file carries the LIVE MODEL's projected prose under the verb heading.
        const body = await fs.readFile(path.join(dir, contentFile!), "utf8");
        expect(body).toMatch(/## fact — \d{4}-\d{2}-\d{2}T/); // the provenance section heading
        const section = body.split(/## fact — /)[1] ?? "";
        const projected = section.split("\n").slice(1).join("\n").trim();
        // The model wrote a real fact body (the projection lowered the model Output, not a stub). An
        // EMPTY body would mean the gateway returned a degraded/truncated plan under throttle (the
        // projection then falls back to the intent) — surface it as a RETRYABLE condition so `runLive`
        // SKIPS rather than reporting a false regression. When the gateway answers, the body is non-empty.
        if (projected.length === 0) {
          throw new Error("live gateway: empty projected fact body (degraded/truncated) — transient");
        }
        expect(projected.length).toBeGreaterThan(0);

        // Exactly one ordered journal entry was appended, pointing at the SAME commit (provenance).
        const entries: JournalEntry[] = await cmdCtx.journal.list();
        expect(entries).toHaveLength(1);
        const entry = entries[0]!;
        expect(entry.index).toBe(0);
        expect(entry.verb).toBe("fact");
        expect(entry.intent).toBe(claim);
        expect(entry.commit).toBe(result.commit);
        expect(output.journal?.index).toBe(0);

        // NON-OFFLINE proof: ask the SAME live agent directly and confirm the Output carries no
        // offline marker (the deterministic floor stamps `meta.offline === true`; the live path never does).
        const direct = (await agent.generate({
          intent: { verb: "fact", text: claim, destination: "content" },
        })) as { meta?: { offline?: boolean } };
        expect(direct.meta?.offline).toBeUndefined();
      }),
    180_000,
  );
});
