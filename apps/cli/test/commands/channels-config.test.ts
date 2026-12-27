/**
 * T036 (038-channels) — the ever.yml `channels:` block is validated through the existing config
 * waterfall; secrets are NAMES only and the auth walk is FAIL-CLOSED by construction.
 * ever-zero-cli · apps/cli/test/commands/channels-config.test.ts
 *
 * `0 validate` (and the host config waterfall) validate the declarative `channels:` block against the
 * VENDORED authoritative schema slice of docs/specs/038-channels/contracts/channels.schema.json:
 *   - a well-formed block (http with a route + an auth strategy, chat-webhook with an hmac secret NAME,
 *     scheduled with a cadence) is accepted;
 *   - a kind with an EMPTY `auth:` list is REJECTED (the walk must FAIL CLOSED — a kind with no
 *     authenticator MUST NOT mount, FR-009 / P9);
 *   - a literal SECRET VALUE in a secret slot is REJECTED — secrets are NAMES only (`^[A-Z][A-Z0-9_]*$`,
 *     Principle 9 / FR-011);
 *   - a `scheduled` kind with no `cadence` is REJECTED (FR-012c); an http kind with no `route` is too;
 *   - an unknown kind name (not a generic transport shape) is REJECTED (no product built in, FR-013).
 *
 * Creds-free / offline-deterministic: a pure schema validation over in-memory objects.
 */

import { describe, expect, it } from "vitest";
import { validateChannels, validateEverYml } from "../../src/ever-yml-schema.js";

const WELL_FORMED = {
  prefix: "/channels",
  kinds: [
    { kind: "http", route: "/ping", methods: ["POST"], auth: [{ strategy: "anonymous" }], needs: { allowAnonymous: true } },
    {
      kind: "chat-webhook",
      route: "/ingest",
      auth: [{ strategy: "hmac", secret: "INGEST_SIGNING_SECRET", header: "X-Signature" }],
      needs: { secrets: ["INGEST_SIGNING_SECRET"] },
    },
    { kind: "scheduled", cadence: "0 9 * * *", auth: [{ strategy: "anonymous" }], needs: { allowAnonymous: true } },
  ],
};

describe("validateChannels — the ever.yml channels: block schema (T036)", () => {
  it("accepts a well-formed channels block (http + chat-webhook + scheduled)", () => {
    expect(validateChannels(WELL_FORMED)).toEqual([]);
  });

  it("REJECTS a kind with an EMPTY auth list (fail-closed; a kind with no authenticator must not mount)", () => {
    const errs = validateChannels({
      kinds: [{ kind: "http", route: "/ping", auth: [] }],
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS a literal secret VALUE in a secret slot (secrets are NAMES only — Principle 9)", () => {
    const errs = validateChannels({
      kinds: [
        {
          kind: "chat-webhook",
          route: "/ingest",
          auth: [{ strategy: "hmac", secret: "sk_live_abcDEF1234567890notaname", header: "X-Signature" }],
        },
      ],
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS a scheduled kind with no cadence (FR-012c)", () => {
    const errs = validateChannels({
      kinds: [{ kind: "scheduled", auth: [{ strategy: "anonymous" }] }],
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS an http kind with no route (Principle 11 — stable mount)", () => {
    const errs = validateChannels({
      kinds: [{ kind: "http", auth: [{ strategy: "anonymous" }] }],
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS an unknown kind name (no messaging product is a built-in — FR-013)", () => {
    const errs = validateChannels({
      kinds: [{ kind: "some-product", route: "/x", auth: [{ strategy: "anonymous" }] }],
    });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("the ever.yml schema validates the channels: block in place (the existing waterfall)", () => {
    expect(validateEverYml({ plugins: [], channels: WELL_FORMED })).toEqual([]);
    const errs = validateEverYml({ plugins: [], channels: { kinds: [{ kind: "http", route: "/x", auth: [] }] } });
    expect(errs.length).toBeGreaterThan(0);
  });
});
