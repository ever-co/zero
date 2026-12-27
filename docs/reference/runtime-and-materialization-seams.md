---
title: "Runtime & materialization seams"
sidebar_position: 51
description: "Token + interface reference for the four runtime-layer seams: AgentRuntimeRef, MaterializationProviderRef, ProjectLayoutRef, and ChannelProviderRef."
---

# Runtime & materialization seams

This page is the **token and interface reference** for the four seams that turn Ever Zero from a
web framework that only ever *projects outward* into one that can host a full **runtime** —
own a lifecycle and sessions, receive inbound messages, and (for a runtime whose authored
unit is code) obtain that code through the framework's own generation discipline rather than
forcing code into a facts repo.

All four are **additive native seams**. None changes the fixed substrate (Vite, Nitro/h3, the
plugin kernel) or any existing token; each is minted with the same `defineToken<T>(id)`
ceremony every existing provider ref uses, and is consumed by the kernel through the existing
declarative-selection waterfall. The native, code-free, OSS path remains the default — every
guest runtime, every per-product channel, and every code-generating target is **opt-in**.

| Seam | Token id | Cardinality | Owns | Spec |
|---|---|---|---|---|
| `AgentRuntimeRef` (alias `RuntimeProviderRef`) | `ever.runtime` | one wins per environment | runtime lifecycle, sessions, channel/schedule facets, the materialization hand-off | `docs/specs/035-runtime-provider/` |
| `ProjectLayoutRef` | `ever.layout` | always-on resolver (no plugin) | per-concept layout recognition → a frozen `ResolvedLayout` | `docs/specs/036-agent-layout-recognition/` |
| `MaterializationProviderRef` | `ever.materialize` | one wins per environment | compile facts → a target's required artifacts, eval-gated + cached | `docs/specs/037-generation-layer/` |
| `ChannelProviderRef` | `ever.channel` | one wins per environment | receive an inbound message, bridge it into the pipeline, project the reply | `docs/specs/038-channels/` |

The runtime, layout, and materialization seams (`035`–`037`) are **shipped** —
`MaterializationProviderRef` and its contract live in `@ever-zero/core` / `@ever-zero/plugin` /
`@ever-zero/runtime` / `@ever-zero/kernel` today, and so is `ChannelProviderRef` (`038`). The
illustrative TypeScript lives in each spec's `contracts/` directory (e.g.
`docs/specs/037-generation-layer/contracts/generation-layer.ts`), and each seam's JSON Schema sits
beside it (`*.schema.json`).

The four seams compose in a fixed order at boot: `ProjectLayoutRef` resolves **where the facts
live** first; the selected `AgentRuntimeRef` boots and, if it is code-shaped, hands a
required-artifacts manifest to `MaterializationProviderRef`, which compiles + gates + caches the
artifacts; `ChannelProviderRef` (a runtime attachment facet) then receives inbound messages and
bridges them into the same request pipeline a render uses.

---

## `AgentRuntimeRef` / `RuntimeProviderRef`

**Token:** `defineToken<RuntimeProvider>('ever.runtime')`. `AgentRuntimeRef` is the
canonical name; `RuntimeProviderRef` is an alias for the same socket (matching the
`AgentProviderRef → AgentProvider` pattern). Spec: `docs/specs/035-runtime-provider/`
(FR-001, FR-016).

The **primary runtime attachment point**. A runtime
owns a *lifecycle* (boot / attach / teardown), durable *sessions* that can span many turns,
inbound *channels*, and *schedules* — none of which fit a per-turn `generate(p, o?)` call. So
the existing `AgentProvider` (`generate`/`stream` → a validated `Output`, owned by
`@ever-zero/core`) is re-framed as the runtime's **request-path facet**, obtained via
`requestFacet()`, rather than the attachment point itself (FR-002, FR-003). The existing
`AgentProvider` contract and the default AI-SDK adapter are **unchanged** and continue to win
the request path (Principle 2: the model/runtime is a swappable *field* of the application, not
the handler).

The **native Zero runtime is the default**: a fresh, code-free project boots on it with zero
`ever.yml` runtime wiring, and its request-path facet is the existing default `AgentProvider`,
so the hot path stays byte-identical (FR-010, NFR-001). Additional runtimes are **opt-in
plugins** under `packages/plugins/` (`@ever-zero/plugin-runtime-<name>`), each providing an
`AgentRuntimeRef`, selected by token in `ever.yml`, resolved **once at boot** under a
least-privilege manifest with secrets **by name** (Principle 8, Principle 9). Exactly one
runtime wins per environment; swapping it never touches `@ever-zero/core` or any other plugin.

### Contract surface

```ts
// Illustrative — docs/specs/035-runtime-provider/contracts/runtime-provider.ts
export interface RuntimeProvider {
  readonly capabilities: RuntimeCapabilities;          // honest facet record (FR-013)

  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;       // server:setup phase (FR-009)
  attach(h: RuntimeHandle): Promise<void>;             // wire channels/schedules onto a handle
  teardown(h: RuntimeHandle): Promise<void>;           // idempotent (FR-009, NFR-008)

  // The request-path facet — for the native runtime this returns the existing
  // default AgentProvider (007) UNCHANGED, so the hot path is byte-identical.
  requestFacet(h: RuntimeHandle): AgentProvider;       // (FR-002, FR-003, NFR-001)

  sessions?: SessionFacet;                             // iff capabilities.sessions.provided
  channels?: ChannelFacet;                             // iff capabilities.channels.provided
  schedules?: ScheduleFacet;                           // iff capabilities.schedules.provided

  // Code-shaped runtimes declare their artifacts; production HANDS OFF to the
  // materialization layer — this seam never generates code (FR-008, CON-002).
  requiredArtifacts?(target: ArtifactTarget): RequiredArtifactsManifest;
}
export type AgentRuntime = RuntimeProvider;            // the token-facing name
```

The `RuntimeHandle` returned by `boot` carries a generic `kind` that names the integration
*mechanism* without naming any product (FR-009):

| `RuntimeHandle.kind` | Meaning |
|---|---|
| `in-process` | the engine runs inside this Node process |
| `service` | the engine is a separate HTTP service driven over `handle.baseUrl` |
| `loader` | the engine assembles one prompt from files and calls a model in-process |

### Honest capabilities

A runtime reports which facets it provides through `RuntimeCapabilities`. The request-path
facet is **always** present; sessions, channels, and schedules are each optional and report
their state honestly — an unsupported capability is a typed *"not provided"*, never faked or
silently no-oped (FR-013):

```ts
export interface RuntimeCapabilities {
  readonly request: true;                 // always — every runtime exposes the request facet
  readonly sessions: CapabilityState;
  readonly channels: CapabilityState;
  readonly schedules: CapabilityState;
}
export type CapabilityState =
  | { readonly provided: true;  readonly detail?: Record<string, unknown> }
  | { readonly provided: false; readonly reason?: string };
```

A `Session` is a first-class, **optionally durable** object (`durable: boolean` is *declared*,
not assumed) that can span many turns; per-turn `generate`/`stream` rides inside it via
`session.facet`. Durable-resume and ACL semantics are the runtime's own concern, not the
seam's (FR-005, NFR-008).

### Selection (`ever.yml`)

Runtime selection is **declarative** — a `runtime:` token plus an optional options block —
reaching the kernel through the existing declarative-selection waterfall (the kernel never
opens `ever.yml` itself); secrets are referenced **by name only** (FR-011, FR-016):

```yaml
# ever.yml — omit `runtime:` entirely and the native runtime wins (no codegen, no config).
runtime: "@ever-zero/plugin-runtime-<name>"   # token: @ever-zero/plugin-runtime-<x> | ever-plugin-runtime-<x> | <x>
# secrets are NAMES only (Principle 9) — never a value in ever.yml
secrets:
  model: MODEL_API_KEY
```

### Invariants

- Exactly **one** runtime wins per environment; the **native** runtime is the default when
  none is selected (FR-010). A selected-but-missing runtime **fails loud** — it never silently
  falls back to native and masks the misconfiguration (FR-004; spec clarification CL-3).
- The runtime is resolved **once at boot**; the request path never re-decides it (FR-009).
- Any render `Output` a runtime returns stays `Untrusted<…>` until the policy gate clears it —
  the seam introduces **no** path that marks runtime output trusted (FR-014, Principle 6).
- The contract in `@ever-zero/core` is **vendor- and runtime-agnostic**: no guest-runtime type,
  package, or protocol may leak across it (NFR-005). The core never depends on a runtime plugin.
- Additive: minting `AgentRuntimeRef` does not remove, rename, or break `AgentProviderRef`,
  `GroundingProviderRef`, `DecodeBackendRef`, or any existing seam; a v1 plugin that provides
  only an `AgentProvider` keeps working, hosted by the native runtime (FR-015).

---

## `ProjectLayoutRef`

**Token:** `defineToken<ProjectLayout>('ever.layout')`. Spec:
`docs/specs/036-agent-layout-recognition/` (FR-011).

Unlike the other three, this is **not** a winner-take-all provider: there is exactly one
**always-on native resolver** and no plugin behind it. It recognizes
multiple agent layouts and folder conventions **at once, exactly as they sit on disk, and
never moves or rewrites a single file** (FR-001, FR-002). It resolves **per concept** — "where
does this repo keep instructions / memory / skills / tools / sub-agents / hooks / workflows?" —
and returns a normalized, frozen `ResolvedLayout` that the rest of the runtime consults
instead of hard-coding `.ever/` paths (FR-004, FR-011).

### Recognized conventions and concepts

Three convention families are recognized, in generic native terms (the `Convention` enum):

| `Convention` | What it is | Plugin-gated? |
|---|---|---|
| `ever` | the `.ever/` tree (`.ever/{instructions.md, memory/, skills/, agents/, workflows/, …}`) — the **default** | never |
| `repo-root` | instruction/skill/memory/knowledge/sub-agent/hook/workflow conventions at the repository root | never |
| `filesystem` | a self-contained filesystem agent layout under an `agent/` subtree | only when a runtime plugin is enabled |

Each concept (`instructions`, `memory`, `skills`, `tools`, `agents`, `hooks`, `workflows`,
`knowledge`, plus `channels`/`schedules` for runtime interplay) resolves **independently**, so
one repo may keep different concepts under different conventions.

### Contract surface

```ts
// Illustrative — docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.ts
export interface ProjectLayout {
  readonly root: string;                          // === KernelOptions.root (additive view)
  readonly detected: readonly Convention[];       // every convention found on disk
  locate(concept: Concept): readonly LayoutBinding[];   // ALL bindings (>1 = dual/multi)
  resolve(concept: Concept): LayoutBinding | undefined; // the one precedence-chosen binding
}

export interface LayoutBinding {
  readonly concept: Concept;
  readonly convention: Convention;       // which convention won for THIS concept
  readonly paths: readonly string[];     // resolved fact-paths; >1 = dual recognition
  readonly source: LocationSource;       // which precedence tier chose it
  readonly reason: string;               // human-readable why (backs logging + `0 why`)
}
```

`locate()` returns **all** bindings for a concept (so merging consumers can read both
`.ever/memory/` *and* a root `memory/` — dual/multi recognition, which is nearly free because
the memory tool already normalizes a leading `memory/` prefix); `resolve()` applies precedence
and returns the single authoritative binding for single-source consumers (FR-005).

### Precedence and configuration

Precedence is fixed and **logged**, per concept (FR-007): an explicit
`ever.yml` `layout:` entry **wins** → else `.ever/` wins → else the **single present**
convention is used → else (greenfield) the `.ever/` default. The resolver emits a structured
`ever.layout.binding` event per concept on the existing `ObservabilityPoint`, recording what it
detected, what it chose, and what it shadowed (NFR-007) — so an operator can answer "why did
Zero read instructions from here?" without guessing.

```yaml
# ever.yml — the layout: map. ALL keys optional with sane defaults; purely additive.
layout:
  memory: "memory/"                       # a folder, repo-root-relative
  skills: [".ever/", "knowledge/"]        # an ordered list = additive UNION
  instructions: { from: "repo-root", path: "SOUL.md" }
  # any unset key falls back to the default precedence (.ever/ → single present)
```

A **single sectioned `AGENTS.md`** serves both repo-tooling guidance and served-agent
instruction sections; recognition routes the agent-instruction sections into instruction
assembly without requiring a duplicate file (FR-009).

### Invariants

- **Read-only and non-destructive**: resolution discovers and normalizes paths and assembles
  file *content as data*; it **never** moves, renames, deletes, or rewrites a file to "convert"
  a repo (FR-002, FR-013). It is the most-constrained component in the system: read-only over
  the root, no network, no secrets (Principle 9).
- Resolved **once at boot** (before provider/runtime selection) and then **frozen** for the
  process lifetime; the hot path never re-scans the filesystem (FR-011).
- `ever.yml` is **optional** when a layout is detected; the greenfield `.ever/` default resolves
  with no `ever.yml` at all (FR-015). The `layout:` block reaches the kernel as part of the
  declarative selection the host parses (FR-012).
- `ResolvedLayout` is **runtime-agnostic**: it describes *where each concept lives* in generic
  terms, naming no external framework, and changes no existing `.ever/` behavior (FR-014).

---

## `MaterializationProviderRef`

**Token:** `defineToken<MaterializationProvider>('ever.materialize')` — **shipped** (`@ever-zero/plugin`;
contract in `@ever-zero/core`, engine in `@ever-zero/runtime` `src/materialize/`, resolved once at boot by
`@ever-zero/kernel`'s `resolveMaterialize`). Spec: `docs/specs/037-generation-layer/` (FR-001).

The keystone of runtime plurality: a single native seam that compiles a **code-free** data
repo of declarative facts into the artifacts a selected runtime requires — **including code** —
**on demand**. Exactly one provider wins per environment, resolved once
at boot, selected by token. It is **entered only** when a code-shaped target is selected in
`ever.yml`; the native runtime needs zero generated code, so on the default path the engine is
never entered and the repo stays code-free (FR-023, Principle 1).

This is **the same engine that renders the web, pointed at code instead of HTML**: it maps onto
`@ever-zero/runtime`'s `route → ground → constrain → project` flow, grounding facts with provenance,
constraining a typed output, branding it `Untrusted<T>`, caching by data-version, and promoting
auditable results (NFR-007).

### The six-step pipeline

Per artifact, in order (FR-005): **(1)** select target / read its manifest → **(2)** gather
facts → **(3)** generate → **(4)** eval-gate → **(5)** cache → **(6)** materialize / optionally
commit, with **regenerate-on-change** closing the loop.

The generate step (3) splits three ways, and getting that split right is what makes this the
keystone (FR-007, FR-008):

| Strategy (`GeneratorHint`) | When | How |
|---|---|---|
| `deterministic` | a 1:1 map from a fact to its artifact form exists (a model id, an instructions block, a sandbox choice, an agent scaffold) | deterministic templating, **no model call**; same facts → byte-identical output |
| `ai` | no 1:1 map (a declarative `tools/x.yaml`, or a tool **learned interactively in the `0` CLI chat**) | constrained AI generation through the existing `AgentProviderRef` — the **same** web-render engine — pinned reproducible by `(target, dataVersion, seed)` |
| `copy` | a skill in the Agent-Skills `SKILL.md` format | copied **byte-for-byte, zero-translation** — never generated, never AI-touched, never schema-transformed (the single largest free interop win) |

A `copy` hint may **never** upgrade; an `ai` hint **may** downgrade to `deterministic`.

### Contract surface

```ts
// Illustrative — docs/specs/037-generation-layer/contracts/generation-layer.ts
export interface MaterializationProvider {
  requiredArtifacts(target: TargetRef, ctx: TargetContext): ArtifactManifest;  // step 1
  // step 3 — output born Untrusted; cleared only by the policy gate (Principle 6).
  materialize(facts: FactBundle, target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>>;
  cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey; // step 5
}
```

The required-artifacts manifest is **declared by the target** (its runtime plugin), not
hard-coded in core — the seam dispatches to the registered `MaterializationTarget`, whose
`validate?()` hook invokes that runtime's **own validator through its public CLI**, never by
reimplementing or importing its internals (FR-002, FR-009, NFR-007).

### The eval-gate and the policy gate

Every produced artifact — deterministic, AI, or copied — is born `Untrusted<T>` and **cannot**
be run, cached-as-good, or committed until it clears **both** gates (FR-004, FR-010):

1. The **eval-gate** runs layered, cheapest-first, failing fast (`EvalLayer`):
   `typecheck` (L1, always) → `runtime-validate` (L2, the runtime's own validator, always) →
   `golden` (L3, required before `commit: true`). A later layer never runs if an earlier one
   failed (FR-009).
2. A passing eval-gate **does not** strip `Untrusted` by itself — the candidate must
   additionally pass the **policy gate** (the security feature's `gate()`); only the conjunction
   clears the brand (FR-010). Both the deterministic and AI paths clear the *identical* two
   gates — there is **no** "trusted because deterministic" shortcut (FR-026).

On a gate failure the engine **never** silently materializes the artifact: it takes exactly one
of, in fixed order — bounded AI retry feeding the validator's verbatim diagnostics back as
grounding → a deterministic skeleton that itself re-enters the gate → a hard error — and logs
every outcome (FR-011, FR-012).

### Cache, commit, regenerate

- The cache is keyed on **`(target, dataVersion, seed)`** and reuses the existing two-layer
  `CacheProviderRef` (not a new cache). `dataVersion` is a **content hash of the gathered fact
  subset** for that one artifact — **not** a git SHA — so a cosmetic edit that does not change
  the canonicalized bytes stays a hit (FR-013, FR-014). A hit returns the stored, already-gated
  bytes and skips both generate and eval-gate (FR-016).
- Keying and regeneration are **per-artifact**: editing one fact invalidates only the artifacts
  it feeds; every other artifact stays a hit (FR-015).
- The **default** write location is an `ever.output/`-class **gitignored** build cache,
  configurable via `ever.yml` (`runtime.codegen.outDir`); **nothing** generated lands under
  `.ever/` (FR-017, FR-018).
- `commit: true` is an **opt-in** (default `false`) that additionally writes the artifact into
  the tree as a **clearly-marked generated artifact** (a `@generated` banner + a
  `linguist-generated` marker + a `dataVersion`/`seed` drift line), reviewable in a PR like a
  lockfile, with a **golden eval required** first — never the source of truth (FR-019, FR-020, Principle 10).

```yaml
# ever.yml — the materialize: block. All keys optional; secrets by name.
runtime: "<code-shaped-guest>"            # omit → native → engine never entered
  codegen:
    outDir: ".ever-build"                 # gitignored build cache (configurable; default .ever-build)
materialize:
  commit: false                           # default — cache-only
  seed: 1                                  # part of the cache key
  regenerate: on-fact-change              # default
  eval:
    typecheck: always                      # L1 — cannot be disabled
    runtimeValidate: always                # L2 — cannot be disabled
    golden: on-commit                      # L3 — default
```

### Invariants (the four)

1. **Code is never required** — the native runtime needs none; the engine lies dormant until a
   code-shaped guest is opted in by token (Principle 1, the HARD RULE).
2. **P1 holds** — a generated artifact is categorically a **build artifact, never a fact**; the
   data repo continues to hold only declarative YAML/Markdown (FR-024).
3. **The user may bring code** — an imported project's hand-authored files are used **as-is**;
   the engine fills only the gaps and **never** overwrites a user-authored file (a file with no
   `@generated` marker is off-limits) (FR-025).
4. **A pure-deterministic export target is the deterministic special case** of this **one**
   engine (its manifest carries no `ai` entry), **still** eval-gated + policy-gated — not a
   separate deterministic-adapter subsystem (FR-026).

Every materialized artifact carries a **provenance record** (target, strategy, exact source
facts, `seed`/`dataVersion`, model if AI, per-layer gate verdict, `Untrusted`/`Trusted` status)
surfaced by `0 why <artifact>` (FR-022, Principle 5/10).

---

## `ChannelProviderRef`

**Token:** `defineToken<ChannelProvider>('ever.channel')`. **Contribution point:**
`definePoint<ChannelKind>('ever.channel-kind')` (`ChannelKindPoint`). Spec:
`docs/specs/038-channels/` (FR-002, FR-003).

Zero renders responses but cannot yet **receive** a message — every protocol it ships
(`@ever-zero/proto-rest`, `@ever-zero/proto-mcp`, `@ever-zero/llms-txt`) is an *outward projection*. This seam
adds the missing **return leg** of bi-modal projection (Principle 7). An external delivery — an
HTTP request to a channel route, a chat webhook, or a scheduled tick — is received,
authenticated under least privilege, verified, normalized into a transport-neutral
`InboundMessage`, gated, and **bridged into the existing request pipeline**
(`route → ground → constrain → project`) as one Agent turn; the reply is then projected back
out as the **same structured `Output`** a render produces (FR-006, FR-007, FR-015).

A channel is the **attachment/lifecycle facet** of the runtime seam (`AgentRuntimeRef`, 035):
a selected guest runtime's own channels bridge through *this same* `ChannelProviderRef` /
`InboundMessage` contract rather than introducing a parallel inbound path, and the core never
names that runtime (FR-014).

### Cardinality: provider vs. contribution

This mirrors the kernel's provider-vs-contribution split (`ProtocolPoint`/`SkillPoint`/
`ToolPoint`): exactly **one** `ChannelProvider` wins per environment (it owns mounting, auth,
and normalization), while channel **kinds** register as **contributions** through
`ChannelKindPoint` — many accumulate, **all** run (FR-002, FR-003).

### Generic channel kinds

Three kinds are specified behind the seam, described **only** as transport shapes — **no**
messaging product is named as a built-in (FR-012, FR-013):

| `ChannelKindName` | Transport shape |
|---|---|
| `http` | a request/response (or streaming) endpoint — the **zero-config OSS default**, exists with no per-product plugin |
| `chat-webhook` | an asynchronous inbound webhook with **signature verification + replay defense** and an **out-of-band reply** |
| `scheduled` | a timer/cron tick synthesized into an inbound turn with a `scheduled` sender |

Concrete per-product channels are **separate opt-in plugins** that contribute a
`ChannelKindPoint` (or provide the `ChannelProviderRef`); the OSS-default path (the generic
`http` kind, no third-party credentials) works with zero plugins (FR-013).

### Contract surface

```ts
// Illustrative — docs/specs/038-channels/contracts/channels.ts
export interface ChannelProvider {
  readonly name: string;  // NEVER a messaging-product name in the core (FR-013, CON-001)
  register(kinds: readonly ChannelKind[], bridge: ChannelBridge): Promise<void> | void;
  // receive -> authenticate (ordered, FAIL-CLOSED) -> verify -> normalize ->
  // (brand Untrusted + clear the policy GATE) -> bridge.handle -> reply
  accept(kind: string, req: unknown): Promise<ChannelAuthResult>;   // 401 on auth failure
}

export interface InboundMessage {
  readonly channel: string;
  readonly sender: { id?: string; verified: boolean; kind?: "human" | "scheduled" | "service" };
  readonly conversation: ConversationRef;        // correlation handle (FR-016)
  readonly parts: readonly MessagePart[];         // content — DATA, never a prompt (P5)
  readonly raw: unknown;                          // original payload; never auto-trusted
  readonly receivedAt: string;                    // ISO-8601
}
export type UntrustedInboundMessage = Untrusted<InboundMessage>;
```

A `ChannelKind` declares how it is **mounted** (the inbound route/prefix it owns), its ordered
**auth strategies**, its transport **verify** step (signature/replay defense where the
transport defines it — rejecting *before* normalization), its **normalize** step (raw →
`InboundMessage`), and its **reply**/`stream` projection (FR-004, FR-005). The `ChannelBridge`
threads a *gate-cleared* `InboundMessage` into the **unchanged** `003-runtime-lifecycle` render
pipeline and returns the handled `Output` for the channel to project — channels add only the
inbound front-half and reply back-half, no second renderer, no cache re-keying (FR-006, FR-015).

### Auth, least privilege, and the gate

- Route auth is an **ordered, fail-closed** walk of `AuthStrategy` steps — each
  `authenticated(principal)` / `skip` / `reject`. If **all skip or any rejects**, the result is
  **401** and **no handle** is created; auth never falls open to an unauthenticated turn
  (FR-009). A `ChannelKind` with an **empty** `authStrategies` list is invalid and must not
  mount.
- Each kind declares a least-privilege **`ChannelManifest`** (inbound routes, network hosts for
  the out-of-band reply leg, and **secret names**) that the kernel reads at resolve; a
  capability the manifest does not declare is unavailable; an unresolvable secret name fails
  **loudly at boot**, not on first payload (FR-010, FR-011). A public endpoint requires an
  explicit `allowAnonymous` opt-in in the manifest — it is never silent.
- Every inbound payload is branded **`Untrusted<InboundMessage>`** and **must** clear the
  policy-before-execution gate before the bridge hands it to the Agent; message content is
  **data, never a prompt** (instructions embedded in a message are never executed), and any
  tool/skill/memory access the turn triggers clears the same gate (FR-008, Principle 5/6).

### Invariants

- The reply is the **same structured `Output`** projected bi-modally (a human rendering or an
  agent-facing Markdown/JSON payload as the channel dictates), recovered to determinism at
  projection — **not** a second free-form output path (FR-007, NFR-001, NFR-005).
- An inbound turn is bounded by the **same** trajectory/turn budget that bounds a render and
  the `0` console agent, and degrades safely on exhaustion — never an invalid structure, never
  a hang (NFR-006).
- Purely additive and OSS-default: the seam, the contribution point, and the three generic
  kinds add capability and remove **none**; enabling channels requires **no code** in the data
  repo (declarative `ever.yml` only — provider token, kind list, route prefixes, secret names,
  cadences) (NFR-007, NFR-008).

---

## Where these fit

These four seams are the **runtime-layer band** (specs `035`–`038`, with siblings `039`
risk-tiers and `040` client-SDK in the same program). They are minted natively and additively;
guest-runtime integration plugins (the opt-in `@ever-zero/plugin-runtime-*` packages), export
adapters (`@ever-zero/export-*`), and per-product channel plugins **provide** these seams from their
own packages and are documented separately. For the full requirement traceability, the
illustrative TypeScript, and the JSON Schemas, read each seam's spec directory under
`docs/specs/` (`035-runtime-provider/`, `036-agent-layout-recognition/`,
`037-generation-layer/`, `038-channels/`).
