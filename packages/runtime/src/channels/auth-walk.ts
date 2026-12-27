/**
 * 038 channels — the ordered, FAIL-CLOSED authentication walk.
 * @ever-zero/runtime · packages/runtime/src/channels/auth-walk.ts
 *
 * Evaluates a kind's ordered `AuthStrategy[]` against a raw delivery and collapses the outcomes into
 * a `ChannelAuthResult`. FAIL-CLOSED is the security boundary: the FIRST strategy that authenticates
 * wins; if EVERY strategy skips, or ANY strategy rejects, the result is `{ ok: false, status: 401 }`
 * with NO handle created — auth NEVER falls open to an anonymous turn. A kind with an EMPTY
 * `authStrategies` list is INVALID and MUST NOT mount (`assertAuthDeclared`). `anonymous` is an
 * EXPLICIT public opt-in: it is only ever one ordered strategy in the walk, never a silent
 * default-accept. Secrets are consulted by NAME only (P9) — a strategy resolves its secret through an
 * injected `(name) => value` resolver; this walker never sees a literal secret value.
 *
 * TODO(T045/T048): the public-endpoint resolution — `anonymous` requires an explicit
 *   `manifest.allowAnonymous` opt-in — is tracked here as the authoritative answer to the
 *   NEEDS-CLARIFICATION (a kind that wants a public endpoint declares an explicit `anonymous`
 *   strategy AND `manifest.allowAnonymous === true`; nothing here ever grants anonymous silently).
 *
 * FR/CON: FR-009 (ordered fail-closed auth walk), FR-010 (least privilege); Constitution P9
 *   (least privilege, secrets by name). CON-001 native-generic.
 */

import type {
  AuthStrategy,
  AuthOutcome,
  ChannelAuthResult,
  ChannelKind,
} from "@ever-zero/core";

/**
 * Run the ordered, FAIL-CLOSED auth walk over `strategies` for a raw delivery. The first strategy
 * that returns `authenticated` wins (its principal is the result); a `reject` short-circuits to a
 * 401 carrying its attributable `reason`; if every strategy `skip`s (or the list is empty), the
 * result is a 401 with NO handle. Never falls open.
 */
export async function runAuthWalk(
  strategies: readonly AuthStrategy[],
  req: unknown,
): Promise<ChannelAuthResult> {
  for (const strategy of strategies) {
    const outcome: AuthOutcome = await strategy.authenticate(req);
    if (outcome.result === "authenticated") {
      return { ok: true, principal: outcome.principal };
    }
    if (outcome.result === "reject") {
      // Any reject FAILS CLOSED immediately, attributably (FR-009).
      return { ok: false, status: 401, reason: outcome.reason };
    }
    // "skip" ⇒ not applicable; try the next strategy.
  }
  // Empty list OR every strategy skipped ⇒ FAIL CLOSED (auth never falls open to anonymous).
  return { ok: false, status: 401, reason: "no auth strategy authenticated the request" };
}

/**
 * Guard: a `ChannelKind` MUST declare a non-empty ordered auth walk or it MUST NOT mount (FR-009,
 * P9). Throws when `authStrategies` is missing or empty — an undeclared auth boundary is unavailable.
 */
export function assertAuthDeclared(kind: ChannelKind): void {
  if (!kind.authStrategies || kind.authStrategies.length === 0) {
    throw new Error(
      `channel kind "${kind.name}" declares no auth strategy — a kind with an empty authStrategies list is invalid and MUST NOT mount (FR-009, P9)`,
    );
  }
}
