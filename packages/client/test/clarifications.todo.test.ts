/**
 * @ever-zero/client · U6 (Phase E — polish) — open-clarification edge-case stubs (T033).
 *
 * Feature: 040-client-sdk. Role: keep every genuine open research item VISIBLE in CI as a
 * `test.todo` until it is resolved by Governance — one per `[NEEDS CLARIFICATION]` recorded in
 * `docs/specs/040-client-sdk/research.md` and the in-code `TODO(Qn)` markers. A `test.todo` is
 * reported by vitest as a pending item (it never silently passes), so an unresolved clarification
 * cannot be forgotten. These are deliberately UNIMPLEMENTED — they assert nothing; they are the
 * standing checklist. When a Qn is resolved, the stub is promoted to a real `it(...)`.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The open
 *   items below are the contract/research NEEDS-CLARIFICATION set, not invented semantics (FR-014).
 *
 * Creds-free / offline: this file runs no transport and no network — it is a pure CI marker.
 */

import { describe, test } from "vitest";

describe("open clarifications (research.md NEEDS-CLARIFICATION — kept visible in CI)", () => {
  // Q1 — capability probe: how a consumer discovers the deployment's advertised audiences/MCP via
  //      info() before requesting a projection, so an absent surface is avoided pre-flight (P5).
  test.todo("Q1: capability probe via info() advertises audiences/mcp before a request");

  // Q2 — unknown / forbidden session: the typed outcome of session({ resume }) for an id the
  //      runtime never minted or refuses (a typed error vs. a fresh handle) (FR-011).
  test.todo("Q2: unknown / forbidden session resume surfaces a typed outcome (not a silent fork)");

  // Q3 — mid-turn stream resume: durability of TurnOptions.startIndex replay across a dropped
  //      connection — a deployment property, not an SDK promise (FR-013, D6).
  test.todo("Q3: mid-turn stream resume via startIndex is an idempotent, deployment-owned replay");

  // Q4 — credential resolution timing: lazy-at-first-request (current default) vs. fail-fast at
  //      construct for a configured authTokenRef (FR-005, P9).
  test.todo("Q4: credential resolution timing — lazy-at-request default vs. fail-fast-at-construct");

  // Q5 — audience validation: whether the SDK pre-flights an unrecognized audience client-side or
  //      defers entirely to the deployment's typed `audience-unsupported` error (FR-010).
  test.todo("Q5: unrecognized-audience validation — client pre-flight vs. deployment-typed error");

  // Q6 — session concurrency: the defined behavior of overlapping in-flight turns on one session
  //      handle (serialize / reject / allow) (FR-011).
  test.todo("Q6: intra-session concurrency — overlapping turns on a single session handle");

  // Q7 — served endpoints / audience-selection mechanism: the EXACT served route + the wire
  //      audience selector (Accept-style header vs. ?audience= query) owned by the serving plugins
  //      (FR-013, CON-002), pinned once those plugins land in-tree.
  test.todo("Q7: served endpoints + audience-selection wire mechanism (owned by serving plugins)");
});
