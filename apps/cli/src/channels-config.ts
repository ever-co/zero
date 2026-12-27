/**
 * channels-config — the ONE declarative `channels:` reader the `0 channels` verb AND the `0 dev`
 * inbound runtime share (038-channels FR-017; §70.3).
 *
 * THE GAP THIS CLOSES (shared seam): the ever.yml `channels:` block reader (`readChannels` +
 * `summarizeKind` + `asStringArray`) used to live PRIVATE inside `commands/channels.ts`, so the
 * `0 dev` node:http server had no way to read the SAME declared kinds the read-only verb surfaces.
 * Extracting it here lets {@link ChannelsRuntime} build the live inbound handlers from the EXACT SAME
 * declaration `0 channels list`/`0 channels inspect` reports — one reader, no drift (FR-017).
 *
 * STRICTLY DATA (Constitution Principle 1): it reads the declarative `channels:` block already in
 * ever.yml (data, never code) and resolves NO secret VALUE — only NAMES (Principle 9). Behavior for
 * `0 channels` is byte-identical to the in-command reader it replaces (the command re-exports these).
 *
 * The native channel seam (`ChannelProviderRef` + the generic kinds) lives in @ever-zero/core/@ever-zero/runtime
 * and is GENERIC — this reader names NO messaging product (CON-001).
 *
 * FR/CON: FR-017 (one declarative source the verb + runtime share), Principle 1 (data, never code),
 *   Principle 9 (secret NAMES only). CON-001 native-generic.
 */

/** The least-privilege summary surfaced for one declared kind (names only — Principle 9). */
export interface ChannelSummary {
  /** The generic channel KIND (a transport shape: http | chat-webhook | scheduled). */
  readonly kind: string;
  /** The inbound mount route(s) this kind declares (relative to the channels prefix). */
  readonly routes: string[];
  /** The network host(s) the out-of-band reply leg may reach (least privilege). */
  readonly hosts: string[];
  /** The secret NAMES this kind needs — NAMES ONLY, never values (Principle 9). */
  readonly secrets: string[];
  /** The cadence a `scheduled` kind consumes (CON-002); omitted for http/chat-webhook. */
  readonly cadence?: string;
  /** Accepted HTTP verbs (http/chat-webhook); omitted for scheduled. */
  readonly methods?: string[];
  /**
   * The DECLARED ordered auth strategies (the authoritative `auth: [{ strategy, secret?, ... }]` array,
   * vendored from `docs/specs/038-channels/contracts/channels.schema.json`). Surfaced as DATA so the
   * runtime builds the fail-closed auth walk from the declaration. Secret slots are NAMES only (P9).
   */
  readonly auth: DeclaredAuthStrategy[];
  /**
   * The EXPLICIT public opt-in (`needs.allowAnonymous: true`). The runtime synthesizes an `anonymous`
   * auth strategy ONLY when the kind ALSO declares an `anonymous` strategy in `auth:` AND this is true —
   * never a silent default-accept (FR-009/P9).
   */
  readonly allowAnonymous?: boolean;
}

/** One declared auth strategy (the authoritative `{ strategy, secret?, header?, ... }` shape). */
export interface DeclaredAuthStrategy {
  /** anonymous | shared-secret | hmac | bearer | jwt | oidc. */
  readonly strategy: string;
  /** A by-NAME secret slot (never a literal value — Principle 9). */
  readonly secret?: string;
  /** The header an inbound credential is read from (e.g. `authorization`). */
  readonly header?: string;
}

/** The declared `channels:` block (prefix + the summarized kinds) — absent ⇒ an empty set. */
export interface DeclaredChannels {
  /** The route prefix enabled kinds mount under; default "/channels". */
  readonly prefix: string;
  /** The summarized kinds, in declaration order. */
  readonly channels: ChannelSummary[];
}

/** One enabled kind entry in the ever.yml `channels.kinds:` block (the parts the reader reads). */
interface RawChannelKind {
  kind?: unknown;
  route?: unknown;
  methods?: unknown;
  cadence?: unknown;
  auth?: unknown;
  needs?: { routes?: unknown; network?: unknown; secrets?: unknown; allowAnonymous?: unknown } | undefined;
}

/** Coerce an unknown into a string[] (filtering non-strings); never throws. */
export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Coerce the declared `auth:` array into typed strategies (filtering malformed entries); never throws. */
function readAuthStrategies(value: unknown): DeclaredAuthStrategy[] {
  if (!Array.isArray(value)) return [];
  const out: DeclaredAuthStrategy[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object") continue;
    const e = entry as { strategy?: unknown; secret?: unknown; header?: unknown };
    if (typeof e.strategy !== "string") continue;
    out.push({
      strategy: e.strategy,
      ...(typeof e.secret === "string" ? { secret: e.secret } : {}),
      ...(typeof e.header === "string" ? { header: e.header } : {}),
    });
  }
  return out;
}

/**
 * Summarize one declared kind into a names-only {@link ChannelSummary}. Routes come from the kind's
 * explicit `route` plus any `needs.routes`; hosts + secret NAMES come from `needs`. No secret VALUE is
 * ever read or resolved here (the reader is creds-free).
 */
export function summarizeKind(raw: RawChannelKind): ChannelSummary {
  const needs = raw.needs ?? {};
  const routes = new Set<string>();
  if (typeof raw.route === "string") routes.add(raw.route);
  for (const r of asStringArray(needs.routes)) routes.add(r);

  const summary: ChannelSummary = {
    kind: typeof raw.kind === "string" ? raw.kind : "unknown",
    routes: [...routes],
    hosts: asStringArray(needs.network),
    // Secret NAMES only (Principle 9) — never a value.
    secrets: asStringArray(needs.secrets),
    // The DECLARED ordered auth strategies (DATA): the runtime builds the fail-closed walk from these.
    auth: readAuthStrategies(raw.auth),
  };
  const methods = asStringArray(raw.methods);
  return {
    ...summary,
    ...(typeof raw.cadence === "string" ? { cadence: raw.cadence } : {}),
    ...(methods.length > 0 ? { methods } : {}),
    // The EXPLICIT public opt-in (`needs.allowAnonymous: true`, DATA): the runtime synthesizes an
    // `anonymous` strategy ONLY when the kind also lists an `anonymous` strategy in `auth:` (FR-009/P9).
    ...(needs.allowAnonymous === true ? { allowAnonymous: true } : {}),
  };
}

/** Read the declared channel kinds + prefix from a parsed ever.yml (absent ⇒ an empty set). */
export function readChannels(config: Record<string, unknown>): DeclaredChannels {
  const block = config.channels;
  if (block === null || typeof block !== "object" || Array.isArray(block)) {
    return { prefix: "/channels", channels: [] };
  }
  const b = block as { prefix?: unknown; kinds?: unknown };
  const prefix = typeof b.prefix === "string" ? b.prefix : "/channels";
  const kinds = Array.isArray(b.kinds) ? (b.kinds as RawChannelKind[]) : [];
  return { prefix, channels: kinds.map(summarizeKind) };
}
