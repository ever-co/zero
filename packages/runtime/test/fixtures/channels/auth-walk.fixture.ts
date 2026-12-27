/**
 * 038 channels fixture (T006) — scripted `AuthStrategy` steps: authenticate / skip / reject.
 * @ever-zero/runtime · packages/runtime/test/fixtures/channels/auth-walk.fixture.ts
 *
 * Role: creds-free, offline scripted strategies the U7 `auth-walk` test drives — one that
 * authenticates a principal, one that skips (not applicable), and one that rejects. The ordered
 * walk FAILS CLOSED: a strategy that authenticates first wins; all-skip => 401; any-reject => 401;
 * the result is attributable (`reason`); auth NEVER falls open to an anonymous turn. These are
 * SCRIPTED FAKES of the seam @ever-zero/runtime CONSUMES (the auth walk under build is never mocked).
 *
 * FR/CON: FR-009 (ordered, fail-closed auth walk — the security boundary). CON-001 native-generic.
 */

import type { AuthOutcome, AuthStrategy } from "./_types.js";

export interface AuthWalkFixture {
  readonly label: string;
  readonly strategy: AuthStrategy;
  readonly outcome: AuthOutcome;
}

const authenticatedOutcome: AuthOutcome = {
  result: "authenticated",
  principal: { id: "user-42", claims: { role: "member" } },
};
const skipOutcome: AuthOutcome = { result: "skip" };
const rejectOutcome: AuthOutcome = { result: "reject", reason: "bad shared secret" };

export const authWalkFixtures: readonly AuthWalkFixture[] = [
  {
    label: "authenticates",
    strategy: { kind: "shared-secret", authenticate: () => authenticatedOutcome },
    outcome: authenticatedOutcome,
  },
  {
    label: "skips (not applicable)",
    strategy: { kind: "bearer", authenticate: () => skipOutcome },
    outcome: skipOutcome,
  },
  {
    label: "rejects",
    strategy: { kind: "shared-secret", authenticate: () => rejectOutcome },
    outcome: rejectOutcome,
  },
];

/** A kind with an EMPTY auth list is INVALID and MUST NOT mount (FR-009 / assertAuthDeclared). */
export const emptyAuthStrategies: readonly AuthStrategy[] = [];

/** An EXPLICIT public opt-in — `anonymous` requires `manifest.allowAnonymous === true` (never silent). */
export const anonymousStrategy: AuthStrategy = {
  kind: "anonymous",
  authenticate: () => ({ result: "authenticated", principal: {} }),
};
