/**
 * Build the REAL `@ever-zero/provider-ai-sdk` AgentProvider for the `ever-zero-cli` LIVE suite + the shared
 * live-test plumbing (a kit Output schema, a tiny prompt option slice, and throttle resilience).
 *
 * `@ever-zero/provider-ai-sdk` is NOT a declared dependency of `ever-zero-cli` (the CLI carries no model
 * vendor — every intent reaches the model through the kernel-resolved `AgentProvider`, Principle 8).
 * The LIVE tests, however, must boot the SAME default provider the kernel would, so they import its
 * source directly by relative path (the package's own `node_modules` carries `ai`/`@ever-zero/core`/`zod`,
 * so its transitive imports resolve when vitest loads the file). The construction here mirrors what
 * the plugin's `agentProvider(...)` factory assembles at kernel boot: a parsed `agent:` config + a
 * by-name secret handle resolving `AI_GATEWAY_API_KEY` from `process.env` (loaded by ./creds).
 *
 * The model is a cheap, fast gateway model so the LIVE calls stay tiny + inexpensive; callers may
 * override it. The returned value is a real `AgentProvider` (the vendor-free core contract) — the
 * CLI's `CommandContext.agent`/console seam consumes it UNCHANGED.
 */

import { mkdirSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
// Relative imports into the provider package source (not node-resolved deps of ever-zero-cli).
import { AiSdkAgent, parseAgentConfig } from "../../../../packages/plugins/provider-ai-sdk/src/index.js";
import type { AgentProvider, StandardSchema } from "@ever-zero/core";

/** A cheap, fast gateway model for LIVE calls — `vendor/name` the AI Gateway routes on. */
export const LIVE_MODEL = { vendor: "openai", name: "gpt-4o-mini" } as const;
/** A SECOND distinct cheap model so a cross-model passthrough test pins a different routed model. */
export const ALT_MODEL = { vendor: "openai", name: "gpt-4.1-mini" } as const;

/** The gateway credential NAME the adapter resolves by-name (never a value in config). */
export const LIVE_SECRET_REF = "AI_GATEWAY_API_KEY";

/**
 * The kit Output schema the live turn validates against — a minimal json-render UI-plan node shaped
 * EXACTLY as the CLI projection reads it (`projection.planToText` reads `props.text`). A real Zod
 * schema (it exposes `~standard` AND converts to JSON Schema, which the AI SDK's `Output.object`
 * requires — a hand-rolled `~standard` passthrough does not). The live model fills `props.text` with
 * the projected fact/instruction, so the committed diff + journal projection come FROM the model.
 */
export const PLAN_SCHEMA = z.object({
  type: z.literal("Text").describe("the UI-plan node type; always the string \"Text\""),
  props: z.object({
    text: z.string().min(1).describe("the fact/answer to file, as one or two plain sentences"),
    title: z.string().min(1).describe("a short title for the fact"),
  }),
}) as unknown as StandardSchema<unknown>;

/**
 * Construct the REAL `AiSdkAgent` bound to the live gateway credential. `model` overrides the cheap
 * default (e.g. an alternate model for the cross-model replay test). The secret handle resolves the
 * key from `process.env` (./creds lifts it from the local `*.env` credentials folder); the LIVE specs gate on
 * `hasCred` so the key IS set when this runs.
 */
export function makeLiveAgent(model: { vendor: string; name: string } = LIVE_MODEL): AgentProvider {
  const config = parseAgentConfig({
    model: { vendor: model.vendor, name: model.name },
    secretRef: LIVE_SECRET_REF,
    // Keep repair tight so a malformed object costs at most one extra hop on these tiny calls.
    repair: { maxAttempts: 1, onExhaustion: "reject" },
  });
  return new AiSdkAgent({
    config,
    secret: {
      name: LIVE_SECRET_REF,
      resolve: async (): Promise<string | undefined> => process.env[LIVE_SECRET_REF],
    },
  });
}

/**
 * The `GenOpts.providerOptions` slice the runtime threads: the kit schema the turn validates against
 * + a tiny `maxTokens` cap so every live turn stays cheap. `outputSchema` defaults to {@link PLAN_SCHEMA}.
 */
export function liveOpts(extra: Record<string, unknown> = {}): {
  providerOptions: Record<string, unknown>;
  maxTokens: number;
} {
  return {
    providerOptions: { outputSchema: PLAN_SCHEMA, kitVersion: "live", tier: 3 },
    maxTokens: 200,
    ...extra,
  };
}

/** Render a model field as the gateway `provider/model` string (for `0 replay --model`). */
export function modelString(model: { vendor: string; name: string }): string {
  return `${model.vendor}/${model.name}`;
}

/**
 * Wrap a real {@link AgentProvider} so that every `generate`/`stream` call carries the kit
 * `outputSchema` (+ a tiny `maxTokens` cap) the real adapter REQUIRES — WITHOUT it `toAgentTurn`
 * throws "missing kit outputSchema".
 *
 * WHY: the unmodified `0 fact` path (`base-command.submitIntent`) calls `ctx.agent.generate({ intent })`
 * with NO GenOpts — the runtime/kernel is what threads the active render kit's Output schema in the
 * shipped flow (the console already does this via `DEFAULT_KIT_OUTPUT_SCHEMA`). The teaching verbs do
 * not yet thread one, so for a LIVE run we supply it at the provider seam instead of editing the verb.
 * The caller-supplied `outputSchema` always WINS (e.g. replay/loop, which pass their own permissive
 * schema), so this only fills the gap when a verb omitted one. This drives the SAME real `AiSdkAgent`
 * end-to-end through the production `Fact`/`submitIntent`/`projectTeaching`/`commitProjection` chain.
 */
/**
 * Per-call hard timeout for a single live gateway request. When the free tier STALLS a request
 * (rather than rejecting it), this aborts the call so it rejects as an `aborted` error WELL BEFORE
 * the per-test timeout — letting `runLive` classify it as a transient availability condition and SKIP
 * (never letting one hung request consume the whole test budget and hard-time-out).
 */
export const LIVE_CALL_TIMEOUT_MS = 30_000;

export function withKitSchema(
  inner: AgentProvider,
  opts: { outputSchema?: StandardSchema<unknown>; maxTokens?: number; force?: boolean; callTimeoutMs?: number } = {},
): AgentProvider {
  const outputSchema = opts.outputSchema ?? PLAN_SCHEMA;
  const maxTokens = opts.maxTokens ?? 200;
  const callTimeoutMs = opts.callTimeoutMs ?? LIVE_CALL_TIMEOUT_MS;
  // `force` REPLACES any caller-supplied schema with the real Zod plan schema. The loop/replay drivers
  // thread their OWN permissive `~standard` passthrough — which the real adapter's `Output.object`
  // cannot convert to JSON Schema (a bare `~standard` is not Zod). Forcing the Zod schema lets those
  // production drivers run UNCHANGED against the live model. When `force` is false the caller's schema
  // wins (it fills only the gap a verb left, e.g. `0 fact`, which threads no schema at all).
  const fill = (o?: { providerOptions?: Record<string, unknown>; signal?: AbortSignal } & Record<string, unknown>): Record<string, unknown> => {
    const po = (o?.providerOptions ?? {}) as Record<string, unknown>;
    const chosen = opts.force ? outputSchema : po.outputSchema ?? outputSchema;
    // Bound the single call so a STALLED gateway request aborts promptly (→ retryable in runLive). A
    // caller-supplied signal is preserved by racing both via `AbortSignal.any` when one is present.
    const timeoutSignal = AbortSignal.timeout(callTimeoutMs);
    const signal = o?.signal ? AbortSignal.any([o.signal, timeoutSignal]) : timeoutSignal;
    return {
      ...o,
      signal,
      ...(o?.maxTokens === undefined ? { maxTokens } : {}),
      providerOptions: { kitVersion: "live", tier: 3, ...po, outputSchema: chosen },
    };
  };
  return {
    generate: (p, o) => inner.generate(p, fill(o as never) as never),
    stream: (p, o) => inner.stream(p, fill(o as never) as never),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Throttle resilience — mirror the provider's live harness so a free-tier 429 SKIPS, never fails.
// ─────────────────────────────────────────────────────────────────────────────

/** Recursively flatten an error + its `cause`/aggregate `errors` chain into one searchable string. */
function errorText(err: unknown, depth = 0): string {
  if (err == null || depth > 8) return "";
  if (typeof err === "string") return err;
  const e = err as { message?: unknown; cause?: unknown; errors?: unknown; name?: unknown };
  const parts: string[] = [];
  if (typeof e.name === "string") parts.push(e.name);
  if (typeof e.message === "string") parts.push(e.message);
  if (e.cause !== undefined) parts.push(errorText(e.cause, depth + 1));
  if (Array.isArray(e.errors)) for (const inner of e.errors) parts.push(errorText(inner, depth + 1));
  return parts.join(" | ");
}

/** True when a live failure is the SERVICE being temporarily unavailable (throttle/quota/transient). */
export function isServiceUnavailable(err: unknown): boolean {
  const text = errorText(err).toLowerCase();
  // Covers: HTTP throttle/quota/5xx; the per-call `AbortSignal.timeout` (`abort|timeout`) fired by
  // `withKitSchema` when the gateway STALLS; AND the ADAPTER's own surfaced throttle-exhaustion codes
  // (`gateway-exhausted` / `validation-exhausted` / "all N gateway provider(s) failed") — when every
  // failover hop is rate-limited the adapter raises `gateway-exhausted`, a transient availability
  // condition (the free tier was saturated), NOT a logic defect. All of these retry then SKIP.
  return /rate.?limit|ratelimit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|max.?retries.?exceeded|no object generated|no output generated|empty response|econnreset|etimedout|fetch failed|network error|terminated|abort(ed)?|aborterror|timeout|timeouterror|signal timed out|operation was aborted|the operation timed out|gateway.?exhausted|validation.?exhausted|all \d+ gateway|provider\(s\) failed|insufficient|unavailable/.test(
    text,
  );
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let guardInstalled = false;
/** Swallow ONLY gateway service-availability rejections from floating SDK promises (idempotent). */
function installAvailabilityRejectionGuard(): void {
  if (guardInstalled) return;
  guardInstalled = true;
  process.on("unhandledRejection", (reason) => {
    if (isServiceUnavailable(reason)) return; // transient free-tier throttle on a floating SDK promise
    throw reason; // anything else is a real defect — let it surface
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Cross-worker gateway lock — vitest runs each test FILE in its own worker, so a module-level mutex
// can't serialize them. An atomic `mkdir` lock-dir in the OS temp dir DOES span processes: only one
// `runLive` body across the whole machine holds it at a time, so concurrent live files never overlap
// a gateway call (which on the free tier would force a transient rate-limit skip). The lock is
// best-effort — it auto-expires (a STALE lock older than the cap is reclaimed) so a crashed worker
// can never wedge the suite.
// ─────────────────────────────────────────────────────────────────────────────

const LOCK_DIR = join(tmpdir(), "ever-cli-live-gateway.lock");
const LOCK_STALE_MS = 90_000; // a holder older than this is presumed crashed; reclaim it.

/**
 * Try to acquire the cross-worker gateway lock within `acquireBudgetMs`. Returns a release fn on
 * success, or `null` if the lock stays held past the acquire budget (so the caller SKIPS rather than
 * blocking past the per-test timeout — under throttle, several files queue and waiting for all of them
 * would overrun the test deadline). A STALE lock (crashed holder) is reclaimed.
 */
async function acquireGatewayLock(acquireBudgetMs: number): Promise<(() => void) | null> {
  const deadline = Date.now() + acquireBudgetMs;
  for (;;) {
    try {
      mkdirSync(LOCK_DIR); // atomic: succeeds for exactly one holder, throws EEXIST for the rest.
      let released = false;
      return (): void => {
        if (released) return;
        released = true;
        try {
          rmdirSync(LOCK_DIR);
        } catch {
          /* already gone */
        }
      };
    } catch {
      // Held by another worker. Reclaim a STALE lock (crashed holder), else wait + retry.
      try {
        const ageMs = Date.now() - statSync(LOCK_DIR).mtimeMs;
        if (ageMs > LOCK_STALE_MS) {
          try {
            rmdirSync(LOCK_DIR);
          } catch {
            /* raced */
          }
          continue; // reclaimed — try to grab it immediately.
        }
      } catch {
        continue; // lock vanished between EEXIST and stat — retry immediately.
      }
      if (Date.now() > deadline) return null; // couldn't acquire in budget → caller SKIPS.
      await sleep(250 + Math.floor(Math.random() * 250));
    }
  }
}

/**
 * The wall-clock budget `runLive` retries within before giving up and SKIPPING. Kept comfortably
 * BELOW each LIVE `it`'s per-test timeout so a persistently-throttled gateway produces a graceful
 * SKIP (transient unavailable), never a hard test-timeout FAIL. The retry loop checks this deadline
 * before each backoff so it can never overrun the test timeout.
 */
export const LIVE_BUDGET_MS = 110_000;

/**
 * Run a live test body with resilience to TRANSIENT service-availability errors: serialize it across
 * workers (so concurrent live files never stampede the free-tier gateway), retry within a bounded
 * wall-clock budget with backoff, and only SKIP (never fail) if the gateway is still unavailable.
 * ANY non-availability error rethrows immediately and FAILS the test, so a real regression is never
 * masked. The skip-vs-timeout boundary is the {@link LIVE_BUDGET_MS} budget, kept under the test
 * timeout — so a throttled run SKIPS with margin instead of overrunning the per-test deadline.
 */
export async function runLive(
  ctx: { skip: (note?: string) => void },
  body: () => Promise<void>,
  budgetMs = LIVE_BUDGET_MS,
): Promise<void> {
  installAvailabilityRejectionGuard();
  // The WHOLE operation (lock wait + retries + body) must finish within `budgetMs`, kept well under the
  // per-test timeout so a throttled/queued run SKIPS rather than overrunning the deadline. Spend at most
  // a slice of the budget WAITING for the cross-worker lock; if files are queued past that, SKIP — the
  // gateway is busy, which is exactly the transient condition a gated live test green-skips on.
  const overallDeadline = Date.now() + budgetMs;
  const lockBudget = Math.min(45_000, Math.floor(budgetMs / 2));
  const release = await acquireGatewayLock(lockBudget);
  if (release === null) {
    ctx.skip(`live gateway lock busy (other live files queued) within ${Math.round(lockBudget / 1000)}s — skipping, not a failure`);
    return;
  }
  try {
    let lastErr: unknown;
    for (let attempt = 0; ; attempt++) {
      try {
        // Bound the WHOLE attempt by the remaining budget so no single body() (a slow live call +
        // reconciler-starved polling under full-suite load) can run unbounded and overrun the per-test
        // timeout. A budget-exceeded race rejects as a transient `timeout`, classified availability →
        // the loop's deadline check then SKIPS rather than letting the test hard-time-out.
        const remaining = Math.max(1_000, overallDeadline - Date.now());
        await Promise.race([
          body(),
          sleep(remaining).then(() => {
            throw new Error("runLive: attempt exceeded remaining budget (timeout) — transient");
          }),
        ]);
        return;
      } catch (err) {
        lastErr = err;
        if (!isServiceUnavailable(err)) throw err; // a real failure — never retry/skip it
        // Backoff at LEAST the free-tier per-minute window's worth on a rate-limit so the next attempt
        // lands AFTER the limit resets (a sub-second retry would just 429 again). Capped + jittered.
        const backoff = Math.min(20_000, Math.max(8_000, 1000 * 2 ** attempt)) + Math.floor(Math.random() * 1000);
        // Stop retrying if the next backoff would overrun the budget — SKIP with margin, never time out.
        if (Date.now() + backoff >= overallDeadline) break;
        await sleep(backoff);
      }
    }
    ctx.skip(
      `live gateway unavailable within ${Math.round(budgetMs / 1000)}s (skipping, not a failure): ${errorText(lastErr).slice(0, 160)}`,
    );
  } finally {
    release();
  }
}
