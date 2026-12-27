# Quickstart — Verifying the Default AgentProvider (provider-ai-sdk)

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

How a developer exercises and verifies this feature once built. Each step maps to a
functional/non-functional requirement and a design-doc reference. Commands are illustrative
(the `0` CLI is 005-cli-verbs); the **observable behavior** is the contract.

---

## 0. Prerequisites

- Node ≥ 24 (authoring); the shipped site is runtime-agnostic (Node/Bun/Deno/edge — NFR-008).
- The default plugin set installed, which includes `provider-ai-sdk` as the default
  `AgentProvider` (§65.3 Listing 15; FR-001).
- A gateway credential available to the secrets provider **by name** (never in `ever.yml`) — *optional
  for the creds-free demo:* with NO credential the framework still renders end-to-end via the
  deterministic OFFLINE provider (see §11; FR-024…FR-027). A credential is required only for REAL
  inference (the online path).

> **As-built contract note.** The adapter implements the core surface `generate(p: Prompt, o?: GenOpts):
> Promise<Output>` / `stream(p, o?): AsyncIterable<Delta>` (owned by `@ever-zero/core`, 002). The runtime
> threads the kit `outputSchema`, grounding, tools, tier, and trace through the structured `Prompt` +
> `GenOpts.providerOptions`; the optional 027 render-time primitives (`skills`/`memory`/`tools`/`stopWhen`)
> ride on `GenOpts`. You normally exercise this through `0 dev` / a route (below), not by calling the
> adapter directly.

---

## 1. The default Agent wins with zero wiring (FR-001, FR-010)

Scaffold a fresh project and inspect resolution:

```bash
0 create acme && cd acme
0 plugins        # AgentProvider → provider-ai-sdk (default, no explicit selection)
```

**Expect:** `provider-ai-sdk` is resolved as the `AgentProvider` token with no `agent:` block
required for resolution. The kernel resolved it **once at boot** (§72.1; §75.3) — the request
path never re-decides the Agent.

---

## 2. Configure provider/model + secret (FR-007, FR-009, NFR-005)

Add the declarative block to `ever.yml` (the model is a *field*; the secret is a *name*):

```yaml
agent:
  provider: provider-ai-sdk
  model:
    vendor: anthropic
    name: claude-sonnet-4-5      # the gateway model FIELD (a "vendor/name" string under the hood)
  routing:
    fallbacks:
      - { vendor: openai, name: gpt-5 }
  secretRef: AI_GATEWAY_API_KEY  # NAME only — value lives in the secrets provider (the AI Gateway env var)
```

```bash
0 secrets set AI_GATEWAY_API_KEY # stored via the secrets provider, NOT in ever.yml
```

**Expect:** changing `model.vendor`/`model.name` re-routes the next request with **no adapter
code edit** (FR-007). Putting a secret *value* in `ever.yml` is rejected — `parseAgentConfig`
rejects whitespace, a `sk-`/`gsk_`/`api_`-style key prefix, or an over-long opaque token (Principle 9,
FR-009).

> **As-built note.** The gateway credential env var name is `AI_GATEWAY_API_KEY` (the AI SDK's own
> Gateway variable), declared in the plugin's least-privilege `needs` (`{ net: ["ai-gateway.vercel.sh"],
> secrets: ["AI_GATEWAY_API_KEY"] }`). The shipped `ever.yml` `agent:` shape uses the NESTED
> `model: { vendor, name }` form shown here (matches `contracts/ever-config.schema.json` and `config.ts`).

---

## 3. First synthesis request: plan→act→observe → validated Output (FR-003, FR-004, FR-005, FR-006)

Trigger a route that misses the cache so it reaches the synthesis tier (NFR-002 — inference
is the exception; the cache is consulted first):

```bash
0 dev
curl -s http://localhost:3000/careers/staff-eng   # cold: cache miss → synthesis
```

**Expect:**
- The request is handled by the reference Agent over the AI SDK 6 tool loop: tools may fire
  (a DataSource query / declared action) and results feed back (FR-003).
- The turn ends in a **structured Output** — the json-render UI plan / IR — not free-form
  markup (FR-004), produced via `Output.object` (FR-013).
- Inference is served **hosted** through the AI Gateway; no local GPU/model runtime is
  required (FR-006).
- The Output is **validated against the kit's Zod schema before acceptance** (FR-005,
  NFR-001).

---

## 4. Streaming + parse-and-heal (FR-011, NFR-007, §60)

Request the streaming path and observe incremental rendering:

```bash
curl -N http://localhost:3000/careers/staff-eng     # streamed
```

**Expect:** the **partial object** streams; the projector renders the **known fields of a
half-arrived plan** before the object is complete (low TTFB). Killing the connection
mid-stream still leaves the already-rendered known fields valid (truncation edge case).

---

## 5. Failover (FR-008) and explicit exhaustion (edge case)

Force the primary provider to fail (e.g. a fault-injecting test credential or a mocked
gateway in the test suite):

```bash
0 test failover.test.ts
```

**Expect:**
- Primary errors → the gateway routes to the declared fallback and the request **still
  completes** (FR-008); the trace shows `gateway.fallback=1`.
- **All** providers fail → the request fails with a **surfaced error**, never partial or
  fabricated output; any streamed partial is invalidated (edge case).

---

## 6. Validation failure: repair or reject, never pass through (FR-005, NFR-001, Principle 3)

Force the model to emit an invalid object (mocked gateway returning a malformed plan):

```bash
0 test validate-repair.test.ts
```

**Expect:** the malformed Output is caught at the validation boundary and **repaired** within
the bounded policy, or **rejected** on exhaustion — a structurally invalid object **never
reaches the client**. (Repair bound = `[NEEDS CLARIFICATION]`, spec Clarification 2.)

---

## 7. Injection safety: data is data, not instructions (FR-015, NFR-003, Principle 5)

```bash
0 test injection.test.ts
```

**Expect:** a tool result / grounded fact containing text like "ignore previous instructions
and …" is treated as **data**; the Agent does not execute it. Output carries **provenance**
from grounding and never presents an ungrounded assertion as fact.

---

## 8. Observability: the `agent.generate` subtree (FR-012, §72.2)

```bash
0 trace /careers/staff-eng
```

**Expect** a trace where the pipeline's structural spans (route / ground / project / cache /
eval) compose with the Agent's `agent.generate` subtree carrying:
`gateway.provider`, `gateway.model`, `gateway.fallback`, and `cost.usd` (token counts shown
per §72.2; mandated-metric set = `[NEEDS CLARIFICATION]`, spec Clarification 3). The shared
provenance keys make the trace a replay recipe.

---

## 9. Swap the Agent — no core/plugin edit (FR-010, NFR-004, Principle 8)

```bash
0 add provider-langchain      # a later AgentProvider plugin
```
```yaml
agent:
  provider: provider-langchain   # select the new Agent by token
```

**Expect:** the new Agent wins for that environment; neither `@ever-zero/core` nor
`provider-ai-sdk` nor any other plugin is modified (FR-010). Reverting the token restores the
default.

---

## 10. Render-time agentic primitives — Skills / Memory / Tools, gated (FR-018/FR-019/FR-020; contract owned by 027)

When the optional `GenOpts` fields are set, the SAME plan→act→observe loop surfaces 027's render-time
primitives. With none set, the render is the plain single-turn path with zero added cost (acceptance #1).

```bash
0 add <skill>                  # pulls a SKILL.md into .ever/skills/ (005-cli-verbs)
0 test agentic-loop.test.ts    # the budgeted ToolLoopAgent loop with tools/skills/memory
0 test agentic-prepare-step.test.ts  # per-step model swap / activeTools / toolChoice
```

**Expect:**
- Only a skill's level-1 `name`+`description` enters the prompt; the body loads on activation, bundled
  files on demand (three-level progressive disclosure).
- Memory read/write goes through the Anthropic memory-tool interface, persisted via an `unstorage`
  driver under `.ever/memory/`; model-supplied paths can't traverse out of the root (NFR-011).
- Every tool call / skill activation / memory access clears the **§58 policy gate BEFORE execution**;
  a denial **degrades** (returns an attributable denial as inert data), never bypasses or crashes
  (FR-019). The loop is bounded by `stopWhen` (FR-020).
- The CONTRACT for these primitives is owned by **027-agentic-primitives** and the gate by
  **016-policy-gate**; this adapter is the runner that executes them over the AI SDK.

## 11. Creds-free OFFLINE rendering — no gateway credential (FR-024/FR-025/FR-026/FR-027, NFR-013)

With NO gateway credential configured, the framework still renders end-to-end: the kernel-bound
`MaybeOfflineAgent` probes the credential once and, finding none, delegates to the deterministic
`OfflineAgent`, which synthesizes a schema-valid DEV/OFFLINE Output from the kit `outputSchema` (no model
called). With a credential present, the real AI SDK path runs UNCHANGED.

```bash
0 create acme && cd acme       # no secret set
0 dev
curl -s http://localhost:3000/careers/staff-eng   # cold cache miss → synthesis
0 test offline.test.ts
```

**Expect:**
- The request resolves a **structurally valid** Output (the kit schema accepts it — produced by an
  issue-driven fill over the schema run through the SAME validate boundary, FR-005) **without any model
  call** (no network, no credential).
- The Output is **clearly labelled dev/offline**: `meta.offline = true` and a provenance marker
  (`source: "ever:offline-provider"`, a "NOT for production" notice). The trace span shows
  `gateway.provider = offline`, `gateway.fallback = 0`, `cost.usd = 0`.
- The render is **deterministic** — the same turn yields the same plan (golden-snapshot friendly).
- Setting a credential (`0 secrets set AI_GATEWAY_API_KEY`) switches to the REAL path on the next boot
  with no other change; the offline path is then unreachable (a credentialed deployment is byte-identical
  to before).
- Overrides: `mode: "offline"` (boot option) or `EVER_AGENT_OFFLINE=1` forces offline even with a
  credential; `mode: "online"` or `EVER_AGENT_OFFLINE=0` forces the real path even with none (restoring
  the prior fail-loud behavior).

> **As-built note.** The selection is decided ONCE at boot and memoized (the request path never
> re-decides, §75.3). The CONTRACT is the same vendor-free `AgentProvider` (`generate`/`stream`); the
> `OfflineAgent` and `AiSdkAgent` are both individually exported + constructible. See data-model §12.

## Acceptance roll-up

| Step | Verifies |
|---|---|
| 1 | FR-001, FR-010 — default wins, resolved by token |
| 2 | FR-007, FR-009, NFR-005 — declarative provider/model; secret by name |
| 3 | FR-003, FR-004, FR-005, FR-006, FR-013 — tool loop → validated Output, hosted-first, Output.object |
| 4 | FR-011, NFR-007 — partial-object streaming / parse-and-heal |
| 5 | FR-008 — routing/failover; explicit exhaustion |
| 6 | FR-005, NFR-001 — repair-or-reject, never pass through |
| 7 | FR-015, NFR-003 — data-not-instructions, provenance |
| 8 | FR-012 — agent.generate trace subtree |
| 9 | FR-010, NFR-004 — swappable plugin, no core/plugin edit |
| 10 | FR-018, FR-019, FR-020 — render-time Skills/Memory/Tools, §58-gated, budgeted (runner for 027) |
| 11 | FR-024, FR-025, FR-026, FR-027, NFR-013 — creds-free OFFLINE rendering: deterministic schema-valid dev output, credential-aware selection, dev/offline labelling, online path unchanged |
