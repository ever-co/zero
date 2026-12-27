/**
 * ever-yml-schema — the REAL JSON-Schema validation backing `0 validate` (FR-026). Creds-free.
 *
 * `0 validate` checks the data repo against its schemas (Principle 5). This module owns the schema
 * for `ever.yml` and one for a teaching-journal entry, compiled with `ajv` (an installed dependency,
 * no network). The schemas reject MALFORMED data — a non-array `plugins:`, a non-string env
 * reference, a journal entry missing its `index`/`verb`, etc. — so a CI gate catches a hand-edited
 * config that drifted from the contract.
 *
 * Principle 9 is enforced structurally too: an `env:` entry must be a NAME string (a reference), and
 * the `additionalProperties` on `env` keeps it a flat `Record<string,string>` so a literal secret
 * object can never hide there.
 */

import { Ajv } from "ajv";
import type { ErrorObject, ValidateFunction } from "ajv";

/**
 * The `ever.yml` `layout:` sub-schema (036 — agent layout & convention recognition; T040). Vendored
 * (inlined) from the AUTHORITATIVE spec copy `@ever-zero/core/src/onramp/layout/agent-layout-recognition.schema.json`
 * (THE SPEC COPY IS AUTHORITATIVE; this is a host-side `ever.yml`-validator slice of its `layout`
 * property + `$defs`). It constrains the OPTIONAL `layout:` override map the CLI (the host) parses
 * out of ever.yml and threads into the kernel `DeclarativeSelection.layout` — the kernel never opens
 * ever.yml (FR-012). All keys are optional with sane defaults: omit the whole block and the resolver
 * auto-detects with `.ever/` as the default (additive — an ever.yml without `layout:` is unchanged).
 *
 * Generic native phrasing (no product names): conventions are `ever` (the `.ever/` tree, default),
 * `repo-root`, and `filesystem` (an `agent/` subtree, runtime-plugin-gated). Recognition is read-only
 * (Principle 9); the resolver never moves/renames/converts a file.
 */
const LAYOUT_VALUE_DEFS = {
  convention: { type: "string", enum: ["ever", "repo-root", "filesystem"] },
  path: { type: "string", minLength: 1, pattern: "^[^\\\\]+$" },
  fromPath: {
    type: "object",
    additionalProperties: false,
    required: ["from", "path"],
    properties: {
      from: { $ref: "#/$defs/convention" },
      path: { $ref: "#/$defs/path" },
    },
  },
  // ANY of: a bare path string, a named convention string, or a {from,path} pair. `anyOf` (not the
  // spec's illustrative `oneOf`) is the correct VALIDATION semantic: a named convention (e.g.
  // "repo-root") is also a syntactically valid bare path string, so the two string forms legitimately
  // OVERLAP — `oneOf` would reject every convention value as matching two sub-schemas. The resolver
  // (not the schema) disambiguates convention-vs-path; the schema only rejects truly malformed input.
  singleLocation: {
    anyOf: [
      { $ref: "#/$defs/path" },
      { $ref: "#/$defs/convention" },
      { $ref: "#/$defs/fromPath" },
    ],
  },
  // EXCLUSIVE concept: exactly one authoritative location (no list form).
  layoutValueExclusive: { $ref: "#/$defs/singleLocation" },
  // UNION-capable concept (skills/knowledge): a single location OR an ordered list (all read).
  layoutValueUnion: {
    oneOf: [
      { $ref: "#/$defs/singleLocation" },
      { type: "array", minItems: 1, items: { $ref: "#/$defs/singleLocation" } },
    ],
  },
} as const;

/** The `layout:` map sub-schema — closed concept set; skills/knowledge accept a union list. */
const LAYOUT_SCHEMA = {
  $defs: LAYOUT_VALUE_DEFS,
  type: "object",
  additionalProperties: false,
  properties: {
    instructions: { $ref: "#/$defs/layoutValueExclusive" },
    memory: { $ref: "#/$defs/layoutValueExclusive" },
    skills: { $ref: "#/$defs/layoutValueUnion" },
    tools: { $ref: "#/$defs/layoutValueExclusive" },
    agents: { $ref: "#/$defs/layoutValueExclusive" },
    hooks: { $ref: "#/$defs/layoutValueExclusive" },
    workflows: { $ref: "#/$defs/layoutValueExclusive" },
    knowledge: { $ref: "#/$defs/layoutValueUnion" },
    channels: { $ref: "#/$defs/layoutValueExclusive" },
    schedules: { $ref: "#/$defs/layoutValueExclusive" },
  },
} as const;

/**
 * The `ever.yml` `compliance:` sub-schema (039 — risk tiers & the native governance ENGINE). Vendored
 * (inlined) from the AUTHORITATIVE spec copy `docs/specs/039-risk-tiers/contracts/compliance-config.schema.json`
 * (THE SPEC COPY IS AUTHORITATIVE; this is a host-side `ever.yml`-validator slice of it). It constrains
 * the OPTIONAL declarative `compliance:` block the CLI (the host) parses out of ever.yml and threads into
 * the kernel `DeclarativeSelection.compliance` — the kernel never opens ever.yml (Principle 1).
 *
 * The `risk_tier` is the closed four-tier union (low|standard|high|critical); an unknown value is
 * REJECTED here (and at kernel selection) — never defaulted or admitted (FR-016). `kill_switch` is the
 * declarative engage control (a boolean flag + a by-NAME transport secret, Principle 9 — never a literal
 * secret). `frameworks` is an OPAQUE pass-through reserved for 047-compliance-frameworks: this engine
 * never interprets it (FR-017), so the schema accepts any shape there. ADDITIVE — an ever.yml without a
 * `compliance:` key is unchanged (the engine still resolves the default tier `standard` at boot, FR-002).
 *
 * Native-generic phrasing: no regulator/framework is named here (the illustrative framework token in the
 * spec examples is NOT reproduced in shipped code).
 */
const COMPLIANCE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    risk_tier: { type: "string", enum: ["low", "standard", "high", "critical"] },
    kill_switch: {
      type: "object",
      additionalProperties: false,
      properties: {
        engaged: { type: "boolean" },
        // a by-NAME transport secret reference (Principle 9), never a literal secret value.
        transportSecret: { type: "string", minLength: 1 },
      },
    },
    audit: {
      type: "object",
      additionalProperties: true,
      properties: {
        // an audit transport referenced BY NAME (Principle 9) — the value lives in the secret store.
        transportSecret: { type: "string", minLength: 1 },
      },
    },
    // RESERVED for 047-compliance-frameworks — an opaque pass-through this engine never interprets.
    frameworks: true,
  },
} as const;

/**
 * The `ever.yml` `channels:` sub-schema (038-channels; T036). Vendored (inlined) from the AUTHORITATIVE
 * spec copy `docs/specs/038-channels/contracts/channels.schema.json` — THE SPEC COPY IS AUTHORITATIVE;
 * this is a host-side `ever.yml`-validator slice of its `channels` property + the channel `$defs`. It
 * validates the declarative inbound-channels block: a route prefix + the enabled, GENERIC channel KINDS
 * (`http` | `chat-webhook` | `scheduled` — transport shapes only; no messaging product is a built-in,
 * FR-013) and their config.
 *
 * LOAD-BEARING invariants enforced structurally (no runtime needed to catch a misconfigured block):
 *   - every kind's `auth:` walk is NON-EMPTY (`minItems: 1`) — a kind with no authenticator MUST NOT
 *     mount; the walk FAILS CLOSED (FR-009, Principle 9);
 *   - secrets are referenced BY NAME only (`^[A-Z][A-Z0-9_]*$`) — a literal secret VALUE is rejected
 *     (Principle 9, FR-011);
 *   - http/chat-webhook MUST declare a mount `route` (Principle 11); `scheduled` MUST declare a
 *     `cadence` (it CONSUMES the existing cadence — CON-002 — and is rejected without one, FR-012c).
 *
 * Additive: an ever.yml without a `channels:` block is unchanged (channels are optional — no provider
 * selected ⇒ nothing mounts). Secret VALUES never resolve here (the host config waterfall is creds-free;
 * the runtime resolves secret NAMES through the secrets-provider/GrantEnforcer boundary, failing loudly
 * at boot on a missing name).
 */
const SECRET_NAME_DEF = { type: "string", pattern: "^[A-Z][A-Z0-9_]*$" } as const;

const CHANNEL_DEFS = {
  channelSecretName: SECRET_NAME_DEF,
  channelKindName: { type: "string", enum: ["http", "chat-webhook", "scheduled"] },
  channelAuthStrategy: {
    type: "object",
    required: ["strategy"],
    properties: {
      strategy: { type: "string", enum: ["anonymous", "shared-secret", "hmac", "bearer", "jwt", "oidc"] },
      // when present, a secret slot MUST be a NAME (never a literal value) — Principle 9 / FR-011.
      secret: { $ref: "#/$defs/channelSecretName" },
      jwksSecret: { $ref: "#/$defs/channelSecretName" },
      header: { type: "string" },
      algorithm: { type: "string" },
      timestampHeader: { type: "string" },
      toleranceSeconds: { type: "integer", minimum: 0 },
      issuer: { type: "string" },
      audience: { type: "string" },
    },
    additionalProperties: false,
  },
  channelManifestNeeds: {
    type: "object",
    additionalProperties: false,
    properties: {
      routes: { type: "array", items: { type: "string", pattern: "^/" }, uniqueItems: true },
      network: { type: "array", items: { type: "string" }, uniqueItems: true },
      secrets: { type: "array", items: { $ref: "#/$defs/channelSecretName" }, uniqueItems: true },
      allowAnonymous: { type: "boolean" },
    },
  },
  channelKindConfig: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "auth"],
    properties: {
      kind: { $ref: "#/$defs/channelKindName" },
      route: { type: "string", pattern: "^/" },
      methods: {
        type: "array",
        items: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        uniqueItems: true,
      },
      cadence: { type: "string" },
      // INVARIANT: non-empty; the walk FAILS CLOSED — a kind with no authenticator MUST NOT mount.
      auth: { type: "array", minItems: 1, items: { $ref: "#/$defs/channelAuthStrategy" } },
      needs: { $ref: "#/$defs/channelManifestNeeds" },
      enabled: { type: "boolean" },
    },
    allOf: [
      {
        // http/chat-webhook MUST declare a mount route (Principle 11).
        if: { properties: { kind: { enum: ["http", "chat-webhook"] } }, required: ["kind"] },
        then: { required: ["route"] },
      },
      {
        // the scheduled kind MUST declare a cadence (FR-012c).
        if: { properties: { kind: { const: "scheduled" } }, required: ["kind"] },
        then: { required: ["cadence"] },
      },
    ],
  },
} as const;

/** The `channels:` block sub-schema — a route prefix + the enabled generic channel KINDS. */
const CHANNELS_SCHEMA = {
  $defs: CHANNEL_DEFS,
  type: "object",
  additionalProperties: false,
  required: ["kinds"],
  properties: {
    prefix: { type: "string", pattern: "^/" },
    kinds: { type: "array", items: { $ref: "#/$defs/channelKindConfig" } },
  },
} as const;

/** The JSON-Schema for `ever.yml` (open record — we constrain only the parts the CLI owns). */
export const EVER_YML_SCHEMA = {
  $id: "ever.yml",
  type: "object",
  // The layout (036) + channel (038) $defs share one namespace so both blocks validate in place.
  $defs: { ...LAYOUT_VALUE_DEFS, ...CHANNEL_DEFS },
  properties: {
    // `plugins:` supports BOTH shapes (053-plugin-management FR-007, additive): the historical
    // installed-name ARRAY, and the MAP form whose entries carry the generic per-plugin options
    // block (`plugins: { "@ever-zero/x": { options: { … } } }` — the canonical `plugins.<name>.options`
    // location the kernel bridge threads into `pluginOptions[<name>]`). A malformed shape (a
    // number, a string, an array of objects) is still rejected.
    plugins: {
      anyOf: [
        { type: "array", items: { type: "string" } },
        {
          type: "object",
          additionalProperties: {
            anyOf: [
              { type: "null" },
              {
                type: "object",
                properties: { options: { type: "object" } },
                additionalProperties: true,
              },
            ],
          },
        },
      ],
    },
    // the OPTIONAL inbound-channels block (038; T036) — validated structurally so a hand-edited
    // `channels:` that drifted from the contract (empty auth, a literal secret, a route-less http kind)
    // is caught by `0 validate`. ADDITIVE: an ever.yml without `channels:` is unchanged.
    channels: {
      type: "object",
      additionalProperties: false,
      required: ["kinds"],
      properties: {
        prefix: { type: "string", pattern: "^/" },
        kinds: { type: "array", items: { $ref: "#/$defs/channelKindConfig" } },
      },
    },
    // env references are NAMES (strings), never literal secret objects (Principle 9).
    env: { type: "object", additionalProperties: { type: "string" } },
    // the OPTIONAL per-concept layout override map (036; T040) — validated structurally so a
    // hand-edited `layout:` that drifted from the contract is caught by `0 validate`. ADDITIVE.
    layout: LAYOUT_SCHEMA,
    // the OPTIONAL declarative governance block (039) — `risk_tier` is the closed four-tier union, so a
    // hand-edited unknown tier is rejected by `0 validate` (FR-016). ADDITIVE — absence ⇒ default tier.
    compliance: COMPLIANCE_SCHEMA,
    link: {
      type: "object",
      properties: { project: { type: "string" }, target: { type: "string" } },
      additionalProperties: false,
    },
    schedule: {
      type: "array",
      items: {
        type: "object",
        properties: {
          command: { type: "string" },
          cadence: { type: "string" },
          kind: { type: "string", enum: ["named", "interval", "cron"] },
        },
        required: ["command", "cadence"],
        additionalProperties: false,
      },
    },
    goals: { type: "array", items: { type: "string" } },
  },
  // plugins/providers extend ever.yml freely — extra top-level keys are allowed.
  additionalProperties: true,
} as const;

/** The JSON-Schema for one teaching-journal entry (mirrors teaching-journal.schema.json). */
export const JOURNAL_ENTRY_SCHEMA = {
  $id: "journal-entry",
  type: "object",
  properties: {
    index: { type: "integer", minimum: 0 },
    verb: { type: "string", minLength: 1 },
    intent: { type: "string" },
    at: { type: "string" },
    tag: { type: "string" },
    commit: { type: "string" },
    author: { type: "string" },
    sideEffecting: { type: "boolean" },
  },
  required: ["index", "verb", "intent", "at"],
  additionalProperties: true,
} as const;

// A single Ajv instance compiles + caches both validators (cheap to reuse; no network, no creds).
// The NAMED `Ajv` export resolves to the constructor under NodeNext ESM (interop-safe).
const ajv = new Ajv({ allErrors: true, strict: false });
const validateEverYmlFn: ValidateFunction = ajv.compile(EVER_YML_SCHEMA);
const validateJournalEntryFn: ValidateFunction = ajv.compile(JOURNAL_ENTRY_SCHEMA);
// The `layout:` map compiled standalone (carries its own `$defs`) so the override map can be
// validated in isolation — e.g. when the host threads it onto the selection (036; T040).
const validateLayoutFn: ValidateFunction = ajv.compile({ $id: "ever.yml#layout", ...LAYOUT_SCHEMA });
// The `channels:` block compiled standalone (carries its own channel `$defs`) so the inbound-channels
// block can be validated in isolation at the config boundary (038; T036).
const validateChannelsFn: ValidateFunction = ajv.compile({ $id: "ever.yml#channels", ...CHANNELS_SCHEMA });

/** Render Ajv errors into human-readable strings prefixed with `subject` (e.g. "ever.yml"). */
function renderErrors(subject: string, errors: ErrorObject[] | null | undefined): string[] {
  if (!errors || errors.length === 0) return [];
  return errors.map((e) => `${subject}${e.instancePath || ""} ${e.message ?? "is invalid"}`.trim());
}

/** Validate a parsed ever.yml document, returning human-readable schema errors (empty when valid). */
export function validateEverYml(doc: unknown): string[] {
  return validateEverYmlFn(doc) ? [] : renderErrors("ever.yml", validateEverYmlFn.errors);
}

/** Validate one parsed journal entry, returning human-readable schema errors (empty when valid). */
export function validateJournalEntry(entry: unknown, index: number): string[] {
  return validateJournalEntryFn(entry)
    ? []
    : renderErrors(`journal[${index}]`, validateJournalEntryFn.errors);
}

/**
 * Validate a parsed `ever.yml` `layout:` override map in isolation (036; T040), returning
 * human-readable schema errors (empty when valid). Exclusive concepts take a single location (bare
 * path | named convention | {from,path}); skills/knowledge additionally accept an ordered union list.
 * An unknown concept key, an unknown convention in a `{from,path}` pair, an array on an exclusive
 * concept, or a malformed location are all rejected against the vendored authoritative schema shape.
 */
export function validateLayout(layout: unknown): string[] {
  return validateLayoutFn(layout) ? [] : renderErrors("ever.yml/layout", validateLayoutFn.errors);
}

/**
 * Validate a parsed `ever.yml` `channels:` block in isolation (038; T036), returning human-readable
 * schema errors (empty when valid). Enforces the LOAD-BEARING invariants structurally: every kind's
 * `auth:` walk is non-empty (FAIL-CLOSED — a kind with no authenticator MUST NOT mount, FR-009 /
 * Principle 9), secrets are NAMES only (a literal value is rejected, Principle 9 / FR-011), http/
 * chat-webhook declare a mount route (Principle 11), and `scheduled` declares a cadence (FR-012c). The
 * channel KINDS are the GENERIC transport shapes only — an unknown kind name (a messaging product) is
 * rejected (no product built in, FR-013). Vendored from the authoritative
 * `docs/specs/038-channels/contracts/channels.schema.json` (that spec copy is authoritative).
 */
export function validateChannels(channels: unknown): string[] {
  return validateChannelsFn(channels) ? [] : renderErrors("ever.yml/channels", validateChannelsFn.errors);
}
