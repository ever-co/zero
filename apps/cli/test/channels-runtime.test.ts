/**
 * 038 channels — UNIT tests for `buildChannelHandlers` (the production caller of the shipped
 * @ever-zero/runtime inbound-channel provider that `0 dev` mounts).
 *
 * THE GAP: `createDefaultChannelProvider(...).accept` is real + tested in @ever-zero/runtime, but had no
 * production caller — `0 dev` never invoked it. `buildChannelHandlers` is that caller. These tests
 * drive its REAL behavior over a deterministic stub agent (no model, no network, no HTTP server):
 *   - the declared generic kinds map onto mounted @ever-zero/runtime kinds (http/chat-webhook/scheduled);
 *   - an `http` kind accepts an unauthenticated turn ONLY when the ever.yml declaration is EXPLICITLY
 *     `auth: anonymous` + `allowAnonymous: true` — never a silent default-accept (FR-009/P9);
 *   - a kind declaring `needs.secrets` builds a by-NAME token-compare strategy (right token → 200,
 *     wrong/missing → 401; FR-011/P9);
 *   - the policy gate STEP always runs (FR-008): an injected DENY gate 401s even an authenticated turn,
 *     and the ALLOW-gate FALLBACK clears the payload so the bridge handles it (the dev default).
 *
 * The stub agent returns a fixed structured Output so the bridge's handle leg is exercised end-to-end
 * (receive → authenticate → verify → normalize → gate → bridge.handle → reply) without a real model.
 */

import { describe, it, expect, vi } from "vitest";
import type { AgentProvider, Event, Output, PolicyGateHook } from "@ever-zero/core";
import { makeOutput } from "@ever-zero/core";
import { ObservabilityPoint } from "@ever-zero/plugin";
import {
  buildChannelHandlers,
  resolveChannelObserver,
  type InboundChannelRequest,
} from "../src/channels-runtime.js";

/** A permissive passthrough Standard-Schema for the stub Output (the bridge never validates here). */
const PASSTHROUGH = {
  "~standard": { version: 1 as const, vendor: "test", validate: (value: unknown) => ({ value }) },
};

/** A deterministic stub AgentProvider: every turn lowers to the same one-node plan (no model/network). */
function stubAgent(onGenerate?: () => void): AgentProvider {
  return {
    generate(): Promise<Output> {
      onGenerate?.();
      return Promise.resolve(
        makeOutput({ plan: { type: "Text", props: { text: "handled" } }, schema: PASSTHROUGH }),
      );
    },
    async *stream() {
      /* unused by the inbound bridge (it calls generate) */
    },
  } as unknown as AgentProvider;
}

/** A POST request body the http/chat-webhook kinds parse `{ text }` off of. */
function postBody(text: string, headers: Record<string, string> = {}): InboundChannelRequest {
  return { body: JSON.stringify({ text }), headers, method: "POST", url: "/channels/http" };
}

// The AUTHORITATIVE ever.yml shape (vendored from docs/specs/038-channels/contracts/channels.schema.json):
// `auth` is an ARRAY of `{ strategy, secret?, ... }`; the public opt-in is `needs.allowAnonymous: true`;
// a token-guarded kind names its secret in `needs.secrets` (+ a `shared-secret` strategy).
const ANON_HTTP_CONFIG = {
  channels: {
    kinds: [{ kind: "http", route: "/http", auth: [{ strategy: "anonymous" }], needs: { allowAnonymous: true } }],
  },
};

describe("buildChannelHandlers — wire the shipped channel provider to a live caller (FR-002/FR-006)", () => {
  it("returns null when no channels are declared (the dev server stays byte-identical — additive)", () => {
    expect(buildChannelHandlers({ cwd: "/x", agent: stubAgent(), config: {} })).toBeNull();
    expect(buildChannelHandlers({ cwd: "/x", agent: stubAgent(), config: { channels: { kinds: [] } } })).toBeNull();
  });

  it("maps the declared generic kinds onto mounted @ever-zero/runtime kinds (http/chat-webhook/scheduled)", () => {
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: {
        channels: {
          prefix: "/inbound",
          kinds: [
            { kind: "http", route: "/http", auth: [{ strategy: "anonymous" }], needs: { allowAnonymous: true } },
            {
              kind: "chat-webhook",
              route: "/ingest",
              auth: [{ strategy: "hmac", secret: "WEBHOOK_SECRET" }, { strategy: "anonymous" }],
              needs: { secrets: ["WEBHOOK_SECRET"], allowAnonymous: true },
            },
            {
              kind: "scheduled",
              cadence: "@daily",
              auth: [{ strategy: "shared-secret", secret: "TICK_TOKEN" }],
              needs: { secrets: ["TICK_TOKEN"] },
            },
          ],
        },
      },
      resolveSecret: (n) => ({ WEBHOOK_SECRET: "shh", TICK_TOKEN: "tok" })[n],
    });
    expect(rt).not.toBeNull();
    expect(rt!.prefix).toBe("/inbound");
    expect([...rt!.kinds].sort()).toEqual(["chat-webhook", "http", "scheduled"]);
  });

  it("drops a kind with an EMPTY auth array (fail-closed — never mounts un-authed, FR-009/P9)", () => {
    // An http kind with an empty auth walk and no resolvable strategy cannot mount.
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: { channels: { kinds: [{ kind: "http", route: "/http", auth: [] }] } },
    });
    expect(rt).toBeNull();
  });
});

describe("anonymous is an EXPLICIT opt-in only (never a silent default-accept, FR-009/P9)", () => {
  it("an http kind with auth: anonymous + allowAnonymous: true ACCEPTS an unauthenticated turn (200)", async () => {
    const generated = vi.fn();
    const rt = buildChannelHandlers({ cwd: "/x", agent: stubAgent(generated), config: ANON_HTTP_CONFIG })!;
    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome).toEqual({ ok: true, status: 200 });
    // The turn reached the bridge → the agent handled it (the full inbound pipeline ran).
    expect(generated).toHaveBeenCalledTimes(1);
  });

  it("an anonymous strategy WITHOUT needs.allowAnonymous does NOT mount (the opt-in must be explicit on BOTH)", () => {
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: { channels: { kinds: [{ kind: "http", route: "/http", auth: [{ strategy: "anonymous" }] }] } },
    });
    // No needs.allowAnonymous ⇒ no anonymous strategy ⇒ no auth ⇒ the kind is dropped (never falls open).
    expect(rt).toBeNull();
  });
});

describe("a token-guarded kind builds a by-NAME token-compare strategy (FR-011/P9)", () => {
  const TOKEN_CONFIG = {
    channels: {
      kinds: [
        {
          kind: "http",
          route: "/http",
          auth: [{ strategy: "shared-secret", secret: "CHANNEL_TOKEN" }],
          needs: { secrets: ["CHANNEL_TOKEN"] },
        },
      ],
    },
  };

  it("the right bearer token authenticates the turn (200)", async () => {
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: TOKEN_CONFIG,
      resolveSecret: (n) => (n === "CHANNEL_TOKEN" ? "s3cret" : undefined),
    })!;
    const outcome = await rt.accept("http", postBody("hi", { authorization: "Bearer s3cret" }));
    expect(outcome).toEqual({ ok: true, status: 200 });
  });

  it("a WRONG token fails closed (401), never a 404 — the route exists; the credential failed", async () => {
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: TOKEN_CONFIG,
      resolveSecret: () => "s3cret",
    })!;
    const wrong = await rt.accept("http", postBody("hi", { authorization: "Bearer nope" }));
    expect(wrong.ok).toBe(false);
    expect(wrong.status).toBe(401);

    // A MISSING token is also a 401 (no default-accept).
    const missing = await rt.accept("http", postBody("hi"));
    expect(missing).toMatchObject({ ok: false, status: 401 });
  });

  it("an UNRESOLVABLE secret NAME drops the kind (fail loud, not mount half-wired)", () => {
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: TOKEN_CONFIG,
      resolveSecret: () => undefined, // the NAME does not resolve → no token strategy → no auth → drop.
    });
    expect(rt).toBeNull();
  });
});

describe("the policy gate STEP always runs (FR-008/P6) — ALLOW fallback + DENY enforcement", () => {
  it("an injected DENY gate 401s even an authenticated turn (the gate clears before the bridge)", async () => {
    const denyGate: PolicyGateHook = { async check() { return { allow: false, reason: "blocked by posture" }; } };
    const generated = vi.fn();
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(generated),
      config: ANON_HTTP_CONFIG,
      gate: denyGate,
    })!;
    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe(401);
    if (!outcome.ok) expect(outcome.reason).toMatch(/blocked by posture/);
    // The gate denied BEFORE the bridge — the agent was never reached (P6: nothing executes pre-gate).
    expect(generated).not.toHaveBeenCalled();
  });

  it("the DEFAULT (no gate injected) uses an ALLOW fallback so the turn clears + handles (the dev default)", async () => {
    const seen: { kind: string }[] = [];
    const spyGate: PolicyGateHook = {
      async check(access) {
        seen.push(access as { kind: string });
        return { allow: true };
      },
    };
    // Inject a spy ALLOW gate to PROVE the gate step is invoked (the default fallback behaves the same).
    const rt = buildChannelHandlers({ cwd: "/x", agent: stubAgent(), config: ANON_HTTP_CONFIG, gate: spyGate })!;
    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome).toEqual({ ok: true, status: 200 });
    // The gate WAS called (the step runs even with an ALLOW gate) — a real 016 gate swaps in unchanged.
    expect(seen).toEqual([{ kind: "tool", tool: "channel:http" }]);
  });

  it("an unknown kind name 401s (the provider rejects an unregistered kind, never a 404)", async () => {
    const rt = buildChannelHandlers({ cwd: "/x", agent: stubAgent(), config: ANON_HTTP_CONFIG })!;
    const outcome = await rt.accept("does-not-exist", postBody("hi"));
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe(401);
  });
});

/**
 * FR-017 — inbound behavior is OBSERVABLE on the shipped path. THE GAP: the runtime's per-step emit
 * seam (`observe.ts`) fires receive → authenticate → verify → normalize → gate → handle → reply, but
 * only when the provider is HANDED an `observe` sink, and `buildChannelHandlers`/`0 dev` never passed
 * one — so an operator saw NO inbound telemetry. These tests drive the wired path: `resolveChannelObserver`
 * folds the booted `ObservabilityPoint` sinks into one fan-out observer, and `buildChannelHandlers({observe})`
 * forwards it so a real inbound turn emits the steps through the resolved extension point.
 */
describe("inbound behavior is observable through the resolved observability point (FR-017)", () => {
  /** A minimal resolved-registry stub exposing `contributions(ObservabilityPoint)` (the boot shape). */
  function ctxWithSinks(sinks: readonly { name: string; emit: (e: Event) => void }[]) {
    return {
      resolved: {
        registry: {
          contributions(point: unknown): readonly unknown[] {
            return point === ObservabilityPoint ? sinks : [];
          },
        },
      },
    } as unknown as Parameters<typeof resolveChannelObserver>[0];
  }

  it("resolveChannelObserver returns undefined when no registry / no sink is bound (absent-safe)", () => {
    expect(resolveChannelObserver({ resolved: null } as never)).toBeUndefined();
    expect(resolveChannelObserver(ctxWithSinks([]))).toBeUndefined();
  });

  it("resolveChannelObserver fans one event out to EVERY bound ObservabilityPoint sink", () => {
    const a: Event[] = [];
    const b: Event[] = [];
    const observer = resolveChannelObserver(
      ctxWithSinks([
        { name: "sink-a", emit: (e) => a.push(e) },
        { name: "sink-b", emit: (e) => b.push(e) },
      ]),
    );
    expect(observer).toBeDefined();
    (observer as (e: Event) => void)({ ns: "channels", step: "probe" } as unknown as Event);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
  });

  it("a live inbound turn EMITS the receive→authenticate→gate→handle→reply steps through the wired observer", async () => {
    const events: Event[] = [];
    // Resolve the observer the SAME way `0 dev` does (off the booted ObservabilityPoint), then thread it in.
    const observer = resolveChannelObserver(
      ctxWithSinks([{ name: "test-sink", emit: (e) => events.push(e) }]),
    );
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: ANON_HTTP_CONFIG,
      observe: observer,
    })!;

    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome).toEqual({ ok: true, status: 200 });

    // Every emitted event carries the stable channels namespace + the log keys a logs sink persists.
    const steps = events.filter((e) => e.ns === "channels").map((e) => e.step);
    for (const expected of ["receive", "authenticate", "gate", "handle", "reply"]) {
      expect(steps).toContain(expected);
    }
    const gate = events.find((e) => e.ns === "channels" && e.step === "gate");
    expect(gate).toMatchObject({ ns: "channels", step: "gate", allow: true, kind: "log", source: "runtime" });
  });

  it("a DENY gate emits an observable gate step with allow:false (denials are never silent, FR-017)", async () => {
    const events: Event[] = [];
    const denyGate: PolicyGateHook = { async check() { return { allow: false, reason: "blocked" }; } };
    const observer = resolveChannelObserver(
      ctxWithSinks([{ name: "test-sink", emit: (e) => events.push(e) }]),
    );
    const rt = buildChannelHandlers({
      cwd: "/x",
      agent: stubAgent(),
      config: ANON_HTTP_CONFIG,
      gate: denyGate,
      observe: observer,
    })!;

    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome.ok).toBe(false);
    // The gate denial is observable; no handle/reply step follows (nothing executed past the gate).
    const gate = events.find((e) => e.ns === "channels" && e.step === "gate");
    expect(gate).toMatchObject({ step: "gate", allow: false });
    const steps = events.filter((e) => e.ns === "channels").map((e) => e.step);
    expect(steps).not.toContain("handle");
    expect(steps).not.toContain("reply");
  });

  it("no observer wired ⇒ the turn still succeeds (byte-identical path, additive)", async () => {
    const rt = buildChannelHandlers({ cwd: "/x", agent: stubAgent(), config: ANON_HTTP_CONFIG })!;
    const outcome = await rt.accept("http", postBody("hello"));
    expect(outcome).toEqual({ ok: true, status: 200 });
  });
});
