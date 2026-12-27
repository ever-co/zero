---
title: Configuration (ever.yml)
sidebar_position: 1
---

# Configuration — `ever.yml`

`ever.yml` is the **one global config file** of an Ever Zero data repo. It is **declarative YAML — facts, never code** (Constitution [Principle 1](../concepts/the-constitution.md)). There is no `ever.config.ts`, no plugin imports, no build wiring: every capability is selected **by token**, and the kernel resolves the winning provider **once at boot**. Swapping the model, cache, render engine, or deploy target is an edit here — never a code change anywhere.

The smallest valid file is what `0 init` writes:

```yaml
plugins: []
```

That alone boots: with no providers selected and no model key, the deterministic **offline provider** answers and the runtime serves at the cheapest tier it can. Everything below is optional and additive.

## Accepted filenames and lookup precedence

The kernel searches for the config file in the following order, stopping at the first match:

1. `ever.yml` (root of the data repo — preferred)
2. `ever.yaml` (alternative extension)
3. `.ever.yml` (dotfile form, for repos that must keep the root clean)

Per-folder overrides use a small `.ever.yml` placed directly in that subtree. Front-matter in a content file also acts as a local override for rendering hints (collection type, route group, singleton flag). The repo-root `ever.yml` always wins for provider selection, secrets references, and global render policy; subtree overrides can only narrow or annotate, never promote a capability. (§46)

:::note
There is no `ever.config.ts`. Configuration is a **fact about the project**, resolved as data, not a program. The Agent can edit `ever.yml` as a reviewable diff when you run `0 add` or change a provider by conversation. (§46)
:::

## Top-level keys

Every key is either a **provider choice** (one wins per environment) or a **list of contributions** (all apply). This is the §32 distinction made concrete in YAML.

| Key | Selects | Shape · § |
|-----|---------|-----------|
| `site` | name, locales, base metadata | value · §46 |
| `git` | the Git host provider | provider · §35 |
| `model` | model provider + route/fallback + structured mode | provider · §34 |
| `grounding` | retriever / RAG source | provider · §34 |
| `data` | data sources (sql / cms / object / search) | providers · §35 |
| `extensions` | enabled protocol & cross-cutting contributions | contributions · §36–§37 |
| `deploy` | the delivery target | provider · §37 |
| `auth` | the auth provider + RBAC policy | provider · §37 |
| `kit` | the render kit / design system | provider · §9.2, §45 |
| `secrets` | named references to env / secret manager | value · §33 |
| `render` | tier policy + budgets + cache TTLs | value · §8, §25 |
| `output` | render output mode (site / app / mobile) | value · §61 |
| `evals` | quality gates + thresholds | value · §9.1 |
| `improve` | self-improvement policy (mode, eval bar) | value · §14, §29 |
*Every provider key takes one token id; the `extensions` key takes a list. The model can edit any of them as a reviewed diff (§46).*

### `site`

```yaml
site:
  name: Acme Careers
  brand:
    voice: clear, candid, and concrete — describe the role, never oversell it
    tone: professional, warm, no hype
  routeBase: /jobs   # where the routed collection mounts: /jobs (index) + /jobs/:id (detail)
```

`brand.voice` / `brand.tone` are grounding facts the Agent honors on every render — the same role `0 tone` plays, expressed as config.

### `data`

```yaml
data:
  - { provider: postgres, connection: secrets:db }
  - { provider: contentful, space: secrets:cf_space }
  - { provider: s3, bucket: acme-media }
```

Each entry is a provider object with a `provider:` id and connection details. All listed sources accumulate; the Agent can query any of them within the constrained tool loop (§16b). Content folders become routed collections through sub-folder marker files — see [The Data Repo Structure](../reference/ever-yml.md#sub-folder-markers) for that pattern.

### Provider selection by token

This is the heart of the file. Every seam is an interface; you pick which token satisfies it. **No vendor is hard-wired.** All provider keys are flat top-level keys — there is no `providers:` wrapper. The canonical form is shown in the annotated example below.

Change the **token**, not the repo. Selecting `deploy: vercel` vs `deploy: cloudflare` vs `deploy: node` is a one-line edit; the data, content, and teaching are untouched. See [Deploying](./deploying.md) and the [seam → package map](../packages.md).

### Provider selection by token — how it works (§46)

Because provider selection is declarative, the console can change it by conversation: "move us to GitLab and self-host the model" becomes `git: gitlab` plus a local `model.provider`, applied as a reviewable diff. The registry (§32) resolves the rest **once at boot** — the request path never re-resolves.

The full `ever.yml` provider form (§46) also supports the `model` key directly at the top level, with gateway fallback routing:

```yaml
# ever.yml — top-level provider form (§46)
site:   { name: acme, locales: [en] }
output: site                             # 'app' | 'mobile' | 'site'
git:    github                           # gitlab | gitea | generic
model:
  provider: aisdk
  route: [anthropic, openai]             # gateway fallback list (§34)
deploy: vercel                           # cloudflare | node | docker
extensions: [mcp, rest, auth]            # 0 add ... appends here
secrets:
  github: env:GITHUB_TOKEN
  db:     env:DATABASE_URL
render:
  tiers: auto
  budget:
    tier3PerMin: 30                      # cap full-synthesis renders per minute (§25)
```

:::tip
Changing `deploy: vercel` to `deploy: cloudflare` or `deploy: node` is a **one-line swap**. The content, teaching, and guidance are entirely untouched — this is Constitution Principle 8 in action.
:::

The kernel resolves the winning provider for each token from the **extension catalog** (§48). Every box in that table — Git host, model, protocol, data source, deploy target, auth, render kit — is on the table and swappable:

| Category | Shape | Example tokens |
|----------|-------|----------------|
| Git host | provider | `git:github`, `git:gitlab`, `git:gitea`, `git:generic` |
| Model / agent | provider | `model:aisdk`, `model:langgraph`, `model:ollama` |
| Grounding / RAG | provider | `grounding:datarepo`, `grounding:llamaindex` |
| Deploy target | provider | `deploy:vercel`, `deploy:cloudflare`, `deploy:node`, `deploy:docker` |
| Auth | provider | `auth:better-auth`, `auth:clerk`, `auth:workos` |
| Render kit | provider | `render:kit-html`, `render:solid`, `render:react` |
| API protocol | contribution | `mcp`, `rest`, `graphql`, `trpc` |

### `render`

```yaml
render:
  seed: 1                    # deterministic projection seed — golden-snapshottable evals
  structuredData: JobPosting # crawlable schema.org structured data on the canonical render
```

A fixed `(intent, dataVersion, seed)` triple is **reproducible** (Constitution [Principle 3](../concepts/the-constitution.md)) — the basis for the golden snapshots under `.ever/evals/`.

### `personalization` (optional, provisional)

:::caution
The `personalization:` key and its schema are not yet finalised in the canonical field reference. The concept doc ([Personalization and Cohorts](../concepts/personalization-and-cohorts.md)) confirms cohort policy is overridable in `ever.yml` but does not yet specify the key name or sub-key schema. Treat this section as provisional — check the [ever.yml Field Reference](../reference/ever-yml.md) before relying on it.
:::

Coarse **visitor classes** only — derived from available claims, never raw PII. The canonical shared render still serves crawlers and anonymous visitors and is never displaced.

> **Invariant:** no identity claim (`email` / `name` / `sub`) may ever enter a shared cache key.

### `improve` (optional)

The promotion loop — opt-in, eval-gated, and reviewable (Constitution [Principle 10](../concepts/the-constitution.md)):

```yaml
improve:
  mode: suggest         # 'suggest' (open PRs) | 'auto' (auto-merge if eval passes) | 'off'
  evalBar: 0.85         # eval threshold required before a diff is proposed
  scope: [instructions, kit]   # what the loop may propose changes to
```

All improvement output lands in `.ever/` as a **reversible commit** — never as app code.

## Secrets are referenced by name — never stored

`ever.yml` never contains a secret value. A provider that needs one declares the **name** in its manifest, and the kernel resolves it through a secrets provider at boot. In config and content you reference a secret **by handle** — the value lives in the environment or a vault, not the repo (Constitution [Principle 9](../concepts/the-constitution.md), §33).

```yaml
secrets:
  github:   env:GITHUB_TOKEN      # read from the GITHUB_TOKEN env var
  db:       env:DATABASE_URL      # read from DATABASE_URL
  apiKey:   secret:AI_GATEWAY_API_KEY   # resolved through the configured secret manager
```

The handle form is `<source>:<NAME>`:

| Source prefix | Where the value lives |
|---------------|-----------------------|
| `env:` | Process environment variable |
| `secret:` | The configured secret manager (e.g. Doppler, 1Password, cloud secret manager) |

:::warning
Never put a raw secret value in `ever.yml`. The file is committed to Git. Any capability that needs a credential must declare it by name in its plugin manifest; the kernel resolves it at boot, under least privilege (§33).
:::

Referencing a secret by handle in a provider config:

```yaml
model:
  provider: aisdk
  route: [anthropic]
  # the aisdk provider reads AI_GATEWAY_API_KEY from the secrets block — never inline
```

See [Writing a plugin](./writing-a-plugin.md#capabilities-and-secrets) for how a plugin manifest declares the secret names it needs.

## The `.ever/` folder

Alongside `ever.yml`, the framework owns a committed, reviewable `.ever/` folder:

| Path | Written by | Holds |
|------|-----------|-------|
| `.ever/instructions.md` | `0 prefer/always/never/tone` | durable guidance |
| `.ever/journal/` | every teaching verb | the ordered teaching journal (`0 replay`) |
| `.ever/skills/` | `0 add <skill>` | installed agent skills |
| `.ever/evals/` | `0 eval` | golden snapshots |
| `.ever/traffic/` | the promotion loop | rolled-up demand + promotions |

The data repo proper stays **code-free**; `.ever/` kit assets are build inputs versioned with the kit.

## Validate it

```bash
0 check          # repo gate, resolved providers, the full command surface
0 config         # read or set ever.yml values
0 validate       # validate content + config against schemas
```

`0 check` prints `isEverRepo`, `booted`, the resolved providers, and `degraded: []` when every selected token resolved cleanly.

## Learn more

- [Part XII · Configuration & Extending](../design/12-configuration-and-extending.md) — §46 provider selection, §47 authoring extensions, §48 the full extension catalog
- [ever.yml Field Reference](../reference/ever-yml.md) — every top-level key, shape, and the design section that defines it
