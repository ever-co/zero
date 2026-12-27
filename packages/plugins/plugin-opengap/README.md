# @ever-zero/plugin-opengap

**Opt-in** compatibility plugin that teaches Ever Zero to **recognize and run agents authored to the
external OpenGap open standard as-is** — no file moved, no code required — behind Ever Zero's existing
native seams. Ever Zero **integrates** the standard via its public, git-native conventions (under the
standard's own license); it **never** copies, forks, vendors, or derives from the OpenGap reference
runtime/CLI. It is the integration-plugin twin of `@ever-zero/deploy-vercel`. See the integration page
[`docs/extending/opengap-recognition.md`](../../../docs/extending/opengap-recognition.md).

> Status: **recognizer + integration edges implemented, Phase E hardened** (feature
> `045-opengap-recognition`). The read-only detection signal, the in-plugin convention + honest
> recognition report, the per-concept recognizers (instructions/skills/memory/knowledge/tools/agents/
> hooks/workflows), the `agent.yaml`→`DeclarativeSelection` bridge, the `compliance/`→039 tier map
> (over a placeholder until 039 lands), the deterministic `MaterializationProviderRef` target, the
> opt-in selection matcher, the ever.yml `opengap:` block validator, the host-side CLI bridge, the
> catalog short-name alias, and the observability events are all live and covered by offline tests.
> Phase E adds the additive-when-off guard, the cross-package native-phrasing CI guard (the `lint`
> script), and the read-only / code-never-required audit. The open `[NEEDS CLARIFICATION]` items
> (partial-signal sub-states, supported standard version(s), `extends`/`dependencies` scope, the field
> support matrix, `ever.yml`-vs-`agent.yaml` precedence, the exact 039 1:1 map, per-guest sidecar
> handling) are recorded as `it.todo` + decision-site source TODOs, each routed to Governance with a
> link to `spec.md` "Clarifications" / `plan.md` "Complexity & Risks".

## Public surface

- **Plugin**: `openGapPlugin` (default export) — opt-in (`apply` predicate), `provides` the
  deterministic 037 target against the real `MaterializationProviderRef` token, and `register`s one
  honest observability sink on the **existing** `ObservabilityPoint` (no new token/point is minted).
- **Recognizer functions** (read-only): `isOpenGapRepo`, `detectOpenGap`, `convention`, `recognize`,
  `readManifest`, `bridgeSelection`, `toRiskTier`, `mapComplianceTier`, `deterministicTarget`,
  `supportRecord`, and `recognize{Instructions,Skills,Memory,Knowledge,Tools,Agents,Hooks,Workflows}`.
- **Observability** (honest support, never faked — all on the **existing** `ObservabilityPoint`):
  `observabilitySink()` (the named `ObservabilityContribution` the plugin registers) plus the pure
  event builders `openGapDetectionEvent(signal)`, `openGapRecognitionEvent()`, and
  `openGapMaterializationEvent(outcome)` (so an operator can answer *"did Ever Zero recognize my OpenGap
  repo, and which conventions did it honor?"*), with the stable event names
  `OPENGAP_DETECTION_EVENT` / `OPENGAP_RECOGNITION_EVENT` / `OPENGAP_MATERIALIZATION_EVENT` and the
  sink name `OPENGAP_OBSERVABILITY_SINK`.
- **Host-side opt-in bridge** (the kernel never opens `agent.yaml`): the HOST calls `readManifest` +
  `bridgeSelection` to fold the recognized manifest's selection fragment (secrets **by name** only)
  into its `DeclarativeSelection`. This is wired generically in `apps/cli` (the plugin is resolved
  from the `@ever-zero/catalog` short name `opengap` — installed at runtime via `0 add opengap`).
- **Opt-in**: `isOpenGapSelected(extensions)`, `OPENGAP_NAME_TOKENS`.
- **Config**: `validateOpenGapConfigBlock(everYmlRoot)`, `openGapConfigSchemaJson` (vendored schema).
- **Capability**: `OPENGAP_NEEDS` / `openGapPluginCapability` (least-privilege; FS read only).

## What it does

Ever Zero supports the OpenGap standard the way an editor supports a file format. The plugin recognizes
the standard's git-native conventions **as-is**:

- `agent.yaml` + `SOUL.md` — the detection fingerprint (both required; a lone file is reported as an
  *incomplete* OpenGap repo, never half-recognized).
- `SOUL.md` / `RULES.md` / `DUTIES.md` / `AGENTS.md` / `PROMPT.md` → assembled into the native
  instruction set (041).
- `skills/<n>/SKILL.md` → **copied byte-for-byte** (the `copy` strategy / `skill-copy` artifact —
  never generated, never transformed).
- `memory/` → recognized as a source for the existing memory store (**no** schema change).
- `knowledge/`, `tools/<n>.yaml`, `agents/<n>/`, `hooks/`, `workflows/` → recognized as facts /
  bridged onto existing surfaces.
- `compliance/` (`risk_tier`) → **mapped** onto the native risk-tier engine (039); SEC is the only
  built-in framework, every other named framework is reported `partial`.

It rides the native seams and defines **no** second layout walker, codegen engine, gate, or telemetry
channel. It **never vendors, forks, or imports** the OpenGap reference runtime/CLI source.

## Opt-in & least privilege

OpenGap support is **off by default** — the native `.ever/` path stays the default. Selecting
`@ever-zero/plugin-opengap` in `ever.yml` (and, optionally, an `opengap:` block — see
`docs/specs/045-opengap-recognition/contracts/opengap-recognition.schema.json`) is what enables
recognition. The default `runMode: native` needs **only filesystem read** of the repo; network and
secrets are empty by default and required only for the explicit opt-in legs.

## Run modes

| `runMode`      | Needs                | Notes                                                            |
| -------------- | -------------------- | --------------------------------------------------------------- |
| `native` (def) | FS read only         | Runs on Ever Zero's native runtime. No external runtime, no codegen. |
| `materialize`  | FS read (+ model)    | Uses 037 to generate typed code for a code-shaped guest runtime — output is Untrusted until the policy gate clears it, cached, gitignored, never under `.ever/` or the OpenGap files. |
| `standard-cli` | env-gated transport  | Drives the agent through the standard's **public** CLI. Never imports/forks its code.            |

## Two documented divergences from the illustrative contract

The vendored `src/contract.ts` notes that `docs/specs/045-opengap-recognition/contracts/opengap-recognition.ts`
is **authoritative**, and records two deliberate divergences:

1. **`RiskTier` / `GovernancePosture` are local placeholders** — feature 039 (the risk-tier engine)
   does not exist in `@ever-zero/core` yet. They will be replaced with `@ever-zero/core` imports additively
   when 039 lands (no public-API change).
2. **`OpenGapConvention` is an in-plugin value object**, not a core `Convention` member — 036's
   `Convention` union is closed and detection is hard-coded in the kernel, so a plugin cannot inject
   a new core convention. The plugin layers its standard-specific mapping over 036's already-generic
   `repo-root` recognition of the `agent.yaml`+`SOUL.md` pair.

## Develop

```sh
pnpm --filter @ever-zero/plugin-opengap build
pnpm --filter @ever-zero/plugin-opengap typecheck
pnpm --filter @ever-zero/plugin-opengap lint   # the cross-package native-phrasing / no-fork CI guard
pnpm --filter @ever-zero/plugin-opengap test
```

All tests are creds-free / offline-deterministic (fixtures under `test/fixtures/` + scripted seam
fakes; no live model, network, or secrets). The one toolchain-gated live test
(`test/live/opengap-validator.live.test.ts`) drives the standard's **public** CLI as a subprocess and
`skipIf`s cleanly on a fresh checkout where that CLI is not installed.
