# Contract: SafetyProfile schema (Standard Schema / Zod-shaped)

**Feature** 016-policy-gate · **Design** §58 (profiles strict/balanced/trusted), Appendix L.3
(Zod via Standard Schema keeps the validator swappable). This sketch is validator-agnostic; Zod
is the default validator, but the *shape* is described against Standard Schema (FR-003).

The three profiles are **ordered by strictness** and share an **absolute floor** no profile may
drop below (`strict ⊇ balanced ⊇ trusted`; Acceptance #7, NFR-001/002).

```ts
import { z } from "zod"; // default validator only; the contract is the Standard-Schema shape

const Host = z.string().min(1).brand<"host">();
const Sri = z.string().regex(/^sha(256|384|512)-[A-Za-z0-9+/=]+$/).brand<"sri">();

const BannedPatternSet = z.object({
  // The §58 minimum is required-true in EVERY profile — floor-eligible, never removable:
  eval: z.literal(true),
  newFunction: z.literal(true),
  rawFetch: z.literal(true),
  cookieAccess: z.literal(true),
  storageAccess: z.literal(true),
  processAccess: z.literal(true),
  extra: z.array(z.object({ id: z.string(), description: z.string() })).optional(),
});

const Budget = z.object({
  maxImports: z.number().int().positive(),       // §58
  maxExecutionMs: z.number().int().positive(),    // §58
  maxNodeCount: z.number().int().positive(),      // §58
  perClientCap: z.object({                         // §76.5
    window: z.enum(["minute", "hour", "day"]),
    maxTier3: z.number().int().nonnegative(),
  }),
  perRouteCap: z.object({
    window: z.enum(["minute", "hour", "day"]),
    maxTier3: z.number().int().nonnegative(),
  }),
});

const AbsoluteFloor = z.object({
  noIframeEver: z.literal(true),        // Constitution P6 / FR-017 / NFR-001
  inertHtmlDefault: z.literal(true),    // FR-011
  sriPinningRequired: z.literal(true),  // FR-008/009
  // [NEEDS CLARIFICATION: whether the §58 banned minimum is also part of the floor]
});

const SafetyProfile = z.object({
  name: z.enum(["strict", "balanced", "trusted"]),
  banned: BannedPatternSet,
  modules: z.object({ allow: z.array(z.string()) }),   // FR-005
  network: z.object({ allow: z.array(Host) }),         // FR-006
  budget: Budget,
  floor: AbsoluteFloor,
});
```

## Cross-profile invariants (asserted by the conformance suite, not by Zod alone)

Given the three resolved profiles `S = strict`, `B = balanced`, `T = trusted`:

1. **Banned monotonicity** — `bannedSet(S) ⊇ bannedSet(B) ⊇ bannedSet(T)`, and all three
   contain the §58 minimum (FR-004, Acceptance #7).
2. **Allowlist monotonicity** — `modules.allow(S) ⊆ modules.allow(B) ⊆ modules.allow(T)` and
   likewise for `network.allow` (a stricter profile permits *fewer* modules/hosts).
3. **Budget monotonicity** — `maxImports(S) ≤ maxImports(B) ≤ maxImports(T)`, likewise
   `maxExecutionMs` and `maxNodeCount` (a stricter profile permits *less*).
4. **Floor identity** — `floor(S) === floor(B) === floor(T)`; no profile may relax it
   (NFR-001/002).

## Selection (declarative, per route/deployment)

The active profile is selected by declarative `ever.yml` config — natural home a `render.profile`
key (cf. §65.3 `render:` block), keeping it operator-set and Agent-readable, never a
`ever.config.ts` (Constitution P1/P9).

```yaml
# ever.yml (illustrative — exact key TBD)
render:
  tiers: auto
  profile: balanced            # strict | balanced | trusted   (FR-003)
  budget: { tier3PerMin: 30 }  # §76.5 spend cap
```

> [NEEDS CLARIFICATION: who selects the profile — operator-only vs. model-selectable — and the
> exact `ever.yml` key. §58 names the profiles but not the selector — spec Clarifications #6.]
