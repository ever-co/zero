# `@ever-zero/plugin`

> **The base every plugin builds on: the `EverPlugin` contract, phantom-typed provider tokens &
> extension points, the `Registrar`, and `definePlugin`.** Carries **no** vendor dependency
> (CON-001, NFR-001, Constitution Principle 8). Spec: `docs/specs/001-plugin-kernel/` (plus the
> additive authoring surfaces from `docs/specs/026-client-execution-tier/` and
> `docs/specs/027-agentic-primitives/`). License: Apache-2.0. Private/`restricted` publish.

The kernel (`@ever-zero/kernel`) **loads** plugins; every plugin **authors against this package**. The
token/point definitions are import-only, so referencing a non-existent capability is a **compile
error**, never a silent runtime miss (FR-002, FR-020). Runtime deps are exactly two:
`@ever-zero/core` (workspace) and `@standard-schema/spec` — only structural types, two phantom-typed
token factories, and a work-free identity helper live here.

## What ships here

### 1. The `EverPlugin` contract — three shapes, one required field

A plugin extends the kernel through **at most three shapes** (FR-021); only `name` is required:

1. **`provides`** — swappable providers: the registry binds **exactly one winner per ref**,
   selected by `ever.yml` via first/bail resolution (FR-003).
2. **`register(reg)`** — contributions to accumulating extension points: **all are kept** (FR-004),
   never overridden.
3. **`hooks`** — typed lifecycle taps, each with a kernel-applied resolution kind: `config`
   (deep-merge waterfall), `repo:resolve` / `model:resolve` (first/bail), `render:setup` /
   `server:setup` (wiring), `build` / `deploy` (sequential, awaited), `observe` (parallel,
   fire-and-forget).

Plus `enforce` (`'pre'`/`'post'` ordering vs core) and `apply` (a `Mode` or predicate filter),
both Vite-style and optional.

### 2. Phantom-typed tokens — compile-time capability identity

`defineToken<T>(id)` mints a `ProviderRef<T>` ("which one? exactly one wins");
`definePoint<T>(id)` mints an `ExtensionPoint<T>` ("what else? all accumulate"). The type
parameter rides in a **module-private `unique symbol` phantom field** — never present at runtime
(the value is just a frozen `{ id }`), but nominal at compile time, so a fabricated, mistyped, or
string-keyed token is rejected by `tsc`, and a `ProviderRef` and an `ExtensionPoint` are never
mutually assignable even at the same `T`. Id validation is **advisory**: `TOKEN_ID_PATTERN` /
`isConventionalTokenId` describe the dotted-namespace convention, but only an empty/non-string id
is a hard `TypeError` (an unusable token fails loud at the definition site).

**Known provider refs** (one wins per ref): `AgentProviderRef`, `AuthProviderRef`,
`CacheProviderRef`, `ChannelProviderRef`, `DataSourceRef`, `DeployTargetRef`, `GitProviderRef`,
`MaterializationProviderRef`, `RenderEngineRef`, `SecretsProviderRef` (051, `ever.secrets` —
the pluggable secrets BACKEND selected by `secrets.provider: <id>`; `get` optional so a
write-only sealed backend and a full-CRUD vault are both valid), `SandboxProviderRef` (054,
`ever.sandbox` — the ACTIVE server-sandbox `SandboxProvider` factory selected by `sandbox: <id>`;
the kernel resolves it once at boot with the `node:vm` OSS floor as the locked default, and the
per-backend tokens `ever.sandbox.vercel`/`ever.sandbox.agentos` coexist), `TransformerRef`.

`ChannelProviderRef` (`defineToken<ChannelProvider>('ever.channel')`, 038) is the **cosmetic
`ever.channel` mirror** of the native inbound-channel seam — surface-consistency only, minted exactly
like the `ever.runtime` / `ever.materialize` duals. One `ChannelProvider` wins per environment; the
token the kernel actually resolves is `@ever-zero/core`'s `ChannelProviderRef` (`@ever-zero/core:channel-provider`).
Its `ChannelProvider` interface is owned by `@ever-zero/core` and re-exported here (type-only) for authoring.
It is **additive / opt-in**: with no `channel:` selection nothing mounts and the project behaves exactly
as today.

`MaterializationProviderRef` (`defineToken<MaterializationProvider>('ever.materialize')`, 037) is
the seam socket for the **generation/materialization layer** — the engine that compiles a code-free
repo of facts into a selected code-shaped runtime's required artifacts on demand. Its
`MaterializationProvider` interface is owned by `@ever-zero/core` and re-exported here (type-only) for
authoring; the engine behind it is `@ever-zero/runtime` (`src/materialize/`). It is **opt-in**: dormant
until a code-shaped `runtime:` target is selected, so the native, code-free path binds nothing.

**Cosmetic mirror tokens** (surface-consistency only — NOT winner-take-all sockets):
`ProjectLayoutRef` (`ever.layout`, 036) and `GovernanceProviderRef`
(`defineToken<GovernanceProvider>('ever.governance')`, 039) mirror always-on `@ever-zero/core` seams
(`@ever-zero/core:project-layout` / `@ever-zero/core:governance`). Their interfaces are owned by `@ever-zero/core`
and imported here type-only; the kernel binds a single DEFAULT for each (no plugin WINS the token).
For governance, a 047 compliance-framework only contributes tier-conditional controls BEHIND the
seam (tighten-only floor) — it never wins the ref.

**Known extension points** (all contributions accumulate): `CommandPoint`, `MiddlewarePoint`,
`ObservabilityPoint`, `ProtocolPoint`, `RenderKitPoint`, plus the agentic-primitive points
`SkillPoint` and `ToolPoint` (027, §16b) — Skills and Tools are **contributions, not providers** —
and the inbound-channel point `ChannelKindPoint` (`definePoint<ChannelKind>('ever.channel-kind')`,
038). Channel **kinds** are likewise contributions (many accumulate, all run, FR-003): the three
generic kinds (`http` | `chat-webhook` | `scheduled` — **transport shapes only**) register here; opt-in
plugins add more. Its `ChannelKind` item type is owned by `@ever-zero/core` and re-exported here for
authoring.

### 3. `definePlugin` — a work-free typed identity helper

`definePlugin(x) === x`: it returns its argument **by reference**, injects no defaults, mutates
nothing, runs no hooks. The single permitted runtime guard rejects a non-object plugin or an
empty/missing `name` (FR-021, FR-024) — an immediate, attributed error at the definition site
instead of an opaque kernel failure later. Keeping it work-free is **load-bearing**: a plugin
module can be imported for its shape without side effects, and the manifest can be read without
execution (FR-012, FR-020).

### 4. The `Registrar` + the read-only manifest

`Registrar.get(point).add(item)` is the whole contribution API — `item` is constrained to the
point's phantom type, so a mismatched contribution is a compile error. The **concrete** Registrar
is supplied by `@ever-zero/kernel` at boot; this package owns only the type. `EverManifest` /
`ResourceNeeds` type the `"ever"` field of a plugin's `package.json`: static, parseable
**without executing the plugin** (FR-012), with least-privilege `needs` (network hosts, secret
**names** only, filesystem scopes — Principle 9).

## Authoring a plugin

```ts
import {
  definePlugin,
  DataSourceRef,        // a phantom-typed ProviderRef<DataSource>: exactly one wins
  ProtocolPoint,        // an ExtensionPoint: all contributions accumulate
} from "@ever-zero/plugin";

export default definePlugin({
  name: "ever-plugin-demo",
  // Providers: one implementation wins per ref, selected by ever.yml (or the Agent).
  provides: [{ ref: DataSourceRef, impl: (ctx) => new DemoSource(ctx) }],
  // Contributions: every plugin's contributions to a point accumulate.
  register(reg) {
    reg.get(ProtocolPoint).add({ path: "/demo", build: handler });
  },
  // Lifecycle hooks the kernel calls in phase order.
  hooks: { observe: (e) => log(e) },
});
```

## Public API surface (named exports)

| Export | Kind | Purpose |
| ------ | ---- | ------- |
| `definePlugin` | fn | the single typed entry point (identity; name guard only) |
| `defineToken`, `definePoint`, `ProviderRef`, `ExtensionPoint` | fn / fn / type / type | mint + type the phantom-typed tokens |
| `TOKEN_ID_PATTERN`, `isConventionalTokenId` | const / fn | advisory id convention (never changes which ids are accepted) |
| `AgentProviderRef`, `AuthProviderRef`, `CacheProviderRef`, `ChannelProviderRef`, `DataSourceRef`, `DeployTargetRef`, `GitProviderRef`, `MaterializationProviderRef`, `RenderEngineRef`, `SecretsProviderRef` (051 `ever.secrets` secrets backend), `TransformerRef` | const | the known provider refs (§32; `MaterializationProviderRef` = 037, `ChannelProviderRef` = 038 cosmetic `ever.channel` mirror, both opt-in) |
| `DurableExecutionProviderRef` (055 `ever.durable-execution`) | const | the durable JOB/COMPUTE HOST seam — one winner per env, selected by `ever.yml` `runner: <id>`; the creds-free local `process` runner is the default (opt-in backends: `@ever-zero/plugin-runner-*`); ORTHOGONAL to `AgentRuntimeRef` (runtime: vs runner:) |
| `AgentRuntimeRef` (035), `ProjectLayoutRef` (036), `GovernanceProviderRef` (039) | const | cosmetic mirror tokens (`ever.runtime`/`ever.layout`/`ever.governance`) of always-on `@ever-zero/core` seams — NOT winner-take-all; the kernel binds a single default |
| `CommandPoint`, `MiddlewarePoint`, `ObservabilityPoint`, `ProtocolPoint`, `RenderKitPoint`, `SkillPoint`, `ToolPoint`, `ChannelKindPoint` | const | the known extension points (§32, §16b; `ChannelKindPoint` = 038 inbound transport kinds) |
| `EverPlugin`, `Mode`, `Lifetime`, `LifecycleHooks`, `ProviderRegistration` | type | the plugin shape + lifecycle bus |
| `Registrar`, `ContributionAccumulator` | type | the contribution API handed to `register(reg)` |
| `EverManifest`, `ResourceNeeds` | type | the read-only `package.json` `"ever"` manifest (§73.2) |
| `defineSkill`, `defineTool` | fn | work-free agentic authoring helpers (027) |
| `stepCountIs`, `hasToolCall`, `isLoopFinished`, `isStopTool`, `defaultStopCondition`, `DEFAULT_STEP_COUNT`, `TOOL_SOURCES` | fn / const | `StopCondition` builders + tool-loop constants (§16b.3) |
| `isValidSkillName`, `isValidSkillDescription`, `SKILL_NAME_PATTERN`, `SKILL_NAME_MAX`, `SKILL_DESCRIPTION_MAX` | fn / const | skill-manifest validation mirrors of `@ever-zero/core` |
| `SkillManifest`, `SkillBody`, `BundledResource`, `DisclosureLevel`, `SkillRef`, `MemoryStore`, `MemoryBackend`, `ToolSource`, `ToolDef`, `ToolSet`, `StopCondition`, `StepContext`, `StepDirective`, `PrepareStep`, `LoopOpts`, `ToolLoop`, `AgenticGenOpts`, `SkillContribution`, `ToolContribution`, `Prompt`, `Output`, `Delta`, `ModelRef`, `StandardSchema` | type | the agentic-primitive shapes a plugin contributes (§16b) |
| `ChannelProvider`, `ChannelKind` | type | the 038 inbound-channel seam contract + its kind item type (re-exported from `@ever-zero/core` for authoring) |
| `definePlacementOptIn`, `definePlacementPolicy`, `PLACEMENT_FLOOR`, `DEFAULT_EXECUTION_PLACEMENT`, `EXECUTION_PLACEMENTS`, `PLACEMENT_OPT_IN_TARGETS`, `CLIENT_BOUNDARIES`, `CLIENT_EXECUTIONS`, `EXECUTION_PROFILE_NAMES` | fn / const | execution-placement policy a plugin/route can SET (026, §58) |
| `ExecutionPlacement`, `ClientBoundary`, `ClientExecution`, `ExecutionProfileName`, `PlacementFloor`, `PlacementPolicy`, `PlacementOptIn`, `ServerSandboxJob`, `PlacementReason`, `ClientRuntimeCapabilities` | type | the placement shapes (never an iframe — Principle 6) |
| `VERSION` | const | package version marker |

Plus the ambient capability + context **types** re-exported for authoring (`AgentProvider`,
`CacheProvider`, `DataSource`, `DeployTarget`, `GitProvider`, `MaterializationProvider`,
`RenderEngine`, `Transformer`, `AuthProvider`, the `*Contribution` item types, `PluginContext`,
`BootContext`, `Config`, `Env`, `Event`, `Server`, and the `*Ctx` hook contexts). These shapes are
owned by `@ever-zero/core` (`MaterializationProvider` re-exported type-only, so referencing the
materialization seam from a plugin never pulls in the engine); today the rest re-export from a local
placeholder module and migrate to `@ever-zero/core` (`TODO(M0)`).

## Boundaries (by design, not gaps)

- **Discovery, loading, config-waterfall, resolution, and lifecycle execution are the kernel's
  job** (`@ever-zero/kernel`, spec 001) — this package does **no** work at import time. Provider
  resolution happens once at boot; nothing here re-resolves.
- The capability **interfaces** the tokens point at are owned by `@ever-zero/core` (002); this package
  re-exports them for authoring only.
- The runner that **executes** the bounded tool loop lives in `@ever-zero/provider-ai-sdk` (007);
  `defineSkill` / `defineTool` and the `StopCondition` builders here do no work.
- The placement **decision** + sandbox hosts live in `@ever-zero/core` + `@ever-zero/runtime` (026); this
  package carries only the policy shapes a plugin sets.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json            → dist/
pnpm typecheck   # tsc --noEmit (src + test tsconfigs)
pnpm test        # vitest run
pnpm test:watch  # vitest
```

## License

[Apache-2.0](../../LICENSE).
