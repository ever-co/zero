# Contract: SRI-pinned dependency manifest

**Feature** 016-policy-gate · **Design** §58 ("Dependencies are pinned with subresource-integrity
hashes into a reviewable manifest — auto-resolve the latest, then freeze") + Appendix L
("supply-chain pinning … auto-resolve latest, then freeze to an SRI-pinned manifest, a good
pattern for Ever Zero's out-of-repo code cache"). FR-008/009, NFR-005. Constitution P1.

The manifest is the **reviewable** record that freezes each third-party dependency to a specific
version and a subresource-integrity hash. It is the **out-of-repo code cache** record — versioned
and cached *with the kit* (§58.1), **never committed to the data repo** (Constitution P1: facts,
never code).

## The resolve-then-freeze model (§58)

```
auto-resolve latest acceptable  →  freeze versions  →  fetch content  →  compute SRI  →  pin in manifest
                                                                          │
on every (re)fetch: verify fetched content digest === pinned integrity ──┘  mismatch ⇒ REJECT (FR-009)
```

## Shape (Standard Schema / Zod-shaped)

```ts
import { z } from "zod";

// Shipped (FR-030): the W3C SRI set sha256|sha384|sha512 is accepted; sha384 is the §58 default and
// the recommended floor. (`sha256` is the weakest, accepted for SRI-spec parity; prefer sha384+.)
const Sri = z.string().regex(/^sha(256|384|512)-[A-Za-z0-9+/=]+$/).brand<"sri">();

const PinnedDep = z.object({
  name: z.string(),            // package name
  version: z.string(),         // the FROZEN resolved version (no ranges, no "latest")
  integrity: Sri,              // SRI digest of the fetched content (FR-008)
});

const SriManifest = z.object({
  generatedAt: z.string().datetime(),
  deps: z.array(PinnedDep),
});
```

> **Shipped (FR-030/031).** `packages/plugins/kit-html/src/policy/sri.ts`: `computeSri`/`buildManifest`
> default to `sha384`; `verifyDep` recomputes with the **pinned digest's own algorithm** (a `sha512`
> pin is verified with `sha512`) and compares in **constant time**; a malformed pin fails closed.
> Dependency resolution **fails closed by default** — a resolver throw becomes
> `Reject{ reason:"sri-mismatch", ruleId:"resolve-failed" }`, never a silent empty manifest
> (`gate.ts` `onResolveError`, default `"reject"`).

## Example manifest (illustrative)

```json
{
  "generatedAt": "2026-06-03T12:00:00Z",
  "deps": [
    { "name": "solid-js",  "version": "1.9.3", "integrity": "sha384-Abc123…" },
    { "name": "@json-render/solid", "version": "0.19.2", "integrity": "sha384-Def456…" }
  ]
}
```

## Invariants (asserted by the conformance suite)

1. **No floating versions** — every `version` is exact; no semver range, no `latest`, no tag
   (FR-008 "freeze").
2. **Every dep is pinned** — every `PinnedDep` carries a valid `integrity`; an unpinned dep MUST
   NOT enter the code cache (NFR-005).
3. **Hash-mismatch rejection** — if fetched content's computed digest ≠ `integrity`, the gate
   returns `Reject{ reason: "sri-mismatch" }` and the content is NOT accepted (FR-009,
   Acceptance #6, Edge case: upstream content changed under a re-resolve).
4. **Reviewable + out-of-repo** — the manifest is a human-reviewable artifact (NFR-005) stored in
   the out-of-repo code cache keyed by `kitVersion`/intent/data-version/seed (§10/§58.1), never in
   the data repo (Constitution P1).

> [NEEDS CLARIFICATION: whether a cached, previously-gated artifact must be **re-gated** when its
> pinned deps are later re-resolved, or whether the freeze makes re-gating unnecessary on the hot
> path — spec NFR-003 / Clarifications #5.]
