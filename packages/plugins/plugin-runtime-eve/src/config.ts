/**
 * @ever-zero/plugin-runtime-eve · config.ts — parse + validate the `runtime.eve` options block (043).
 *
 * Role: turn the merged, deep-waterfall `RuntimeCtx.options` (the `runtime.eve` block) into a typed
 *   {@link EveConfig}. Run-mode/sandbox/commit/codegen are validated; secrets are referenced BY NAME
 *   only (P9) — `assertNoInlineSecret` fails LOUD if a secretRef looks like an inlined value; a
 *   blank/whitespace credential is treated as ABSENT (mirrors the kernel `makeSyncSecret` contract,
 *   never fights it).
 *
 * FR/CON: FR-008 (run-mode + options), FR-016/NFR-002 (declarative selection; secrets by name; blank
 *   ⇒ absent), Constitution P1 (no code in the data repo — `codegen.outDir` is gitignored, NEVER
 *   under `.ever/`), P9 (secrets by name; the model never sees values).
 *
 * THIS UNIT (U2 — config/needs/manifest): `parseEveConfig`/`assertNoInlineSecret` land here (T018).
 *   The parser validates the `runtime.eve` block ONLY (035 selection owns the `providers.agent`
 *   token); it never resolves a secret value (only NAMES are validated for shape).
 */

import type { EveRunMode, EveSandboxBackend } from "./contract.js";
import { SUPPORTED_CHANNELS, type EveChannelName } from "./channels-bridge.js";
import type { EveConnectionDescriptor } from "./connections.js";

/** The codegen output config (nested under `runtime.eve.codegen`). The dir is gitignored, never `.ever/`. */
export interface EveCodegenConfig {
  /** Where the materialized `agent/` tree lands (a gitignored build dir; NEVER under `.ever/`). */
  readonly outDir?: string;
}

/** One declared schedule (the `ever.yml runtime.eve.schedules:` entry — a name + a cron expression). */
export interface EveScheduleConfig {
  /** The schedule's identity (path-style name; root-only). */
  readonly name: string;
  /** The cron expression that fires it. */
  readonly cron: string;
  /** Calendar zone configured in the provider project. */
  readonly timezone?: string;
}

/**
 * The parsed, validated `runtime.eve` config. All keys optional with OSS-first defaults applied by
 * {@link parseEveConfig}. Secrets are NOT here — they are referenced by NAME via the secret accessor.
 */
export interface EveConfig {
  /** Run-mode; default `subprocess`. `attach`/`remote` need `EVE_BASE_URL` (by name). */
  readonly mode: EveRunMode;
  /** Optional supervised IPv4 loopback port. */
  readonly localPort?: number;
  /** Self-host sandbox backend; default `just-bash` (OSS). `vercel` is opt-in-within-opt-in. */
  readonly sandbox: EveSandboxBackend;
  /** Whether the materialized `agent/` tree is committed (marked) or cache-only (default false). */
  readonly commitGenerated: boolean;
  /** Pinned Eve version (pre-1.0; pin, never float). Optional until selected. */
  readonly eveVersion?: string;
  /** The codegen output config (gitignored dir; never `.ever/`). */
  readonly codegen?: EveCodegenConfig;
  /** Optional attach/remote base-URL secret NAME (default `EVE_BASE_URL`). */
  readonly baseUrlSecretName?: string;
  /**
   * Optional transport names for declared bindings. Omission retains legacy defaults.
   */
  readonly channels?: readonly EveChannelName[];
  /**
   * Optional declared schedules (root-only; opt-in). Surfaced through the 035 ScheduleFacet in every
   * mode; the firing owner (Ever Zero-supervised vs host) is reported by capabilities per CL-4 (FR-009).
   */
  readonly schedules?: readonly EveScheduleConfig[];
  /**
   * Optional declared MCP/OpenAPI connections (opt-in). The OSS-default path needs no commercial
   * backend (NFR-004). Mapped to Eve connections by the connections facet (FR-011).
   */
  readonly connections?: readonly EveConnectionDescriptor[];
}

/** The recognized default secret name for the attach/remote base URL. */
export const DEFAULT_BASE_URL_SECRET = "EVE_BASE_URL";

/**
 * Validate the `EveConfigSchema` shape (the vendored eve-config.schema.json). A JSON-schema-shaped
 * descriptor consumed by tests + tooling; the runtime validation is performed by {@link parseEveConfig}.
 *
 * THIS UNIT: stub value so the symbol resolves for tests; T018 lands the real schema descriptor.
 */
export const EveConfigSchema: { readonly $id: string } = {
  $id: "https://zero.ever.co/schemas/043/plugin-runtime-eve.schema.json",
};

/** The recognized run modes (mirrors {@link EveRunMode}). */
const RUN_MODES: ReadonlySet<EveRunMode> = new Set<EveRunMode>([
  "subprocess",
  "attach",
  "remote",
]);

/** The recognized sandbox backends (mirrors {@link EveSandboxBackend}; `vercel` is opt-in-only). */
const SANDBOX_BACKENDS: ReadonlySet<EveSandboxBackend> = new Set<EveSandboxBackend>([
  "just-bash",
  "docker",
  "microsandbox",
  "custom",
  "vercel",
]);

/** An ENV-VAR NAME (never a value): an uppercase identifier. Secrets are referenced by NAME (P9). */
const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

/** Thrown when the `runtime.eve` block is malformed; fails LOUD (no silent default that masks a typo). */
export class EveConfigError extends Error {
  constructor(message: string) {
    super(`@ever-zero/plugin-runtime-eve: ${message}`);
    this.name = "EveConfigError";
  }
}

/**
 * Fail LOUD if a by-name secret reference looks like an INLINED VALUE rather than an env-var NAME
 * (P9, NFR-002). A name matches `^[A-Z][A-Z0-9_]*$`; anything else (a URL, a token, lowercase, spaces)
 * is rejected so a secret value never lands in `ever.yml`. `field` (when given) is named in the error.
 */
export function assertNoInlineSecret(ref: string, field?: string): void {
  if (typeof ref === "string" && SECRET_NAME_RE.test(ref)) return;
  const where = field === undefined ? "" : ` (at ${field})`;
  throw new EveConfigError(
    `secret reference${where} must be an ENV-VAR NAME matching ${SECRET_NAME_RE.source}, ` +
      `not an inlined value — secret values never belong in ever.yml (P9).`,
  );
}

/** Read an optional string key, failing loud if present-but-not-a-string. */
function optionalString(
  options: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = options[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new EveConfigError(`runtime.eve.${key} must be a string when set.`);
  }
  return value;
}

/** Parse + validate the nested `codegen` block (gitignored outDir; NEVER under `.ever/` — P1). */
function parseCodegen(value: unknown): EveCodegenConfig | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null) {
    throw new EveConfigError("runtime.eve.codegen must be an object when set.");
  }
  const raw = value as Record<string, unknown>;
  const outDir = raw["outDir"];
  if (outDir === undefined) return Object.freeze({});
  if (typeof outDir !== "string" || outDir.trim() === "") {
    throw new EveConfigError("runtime.eve.codegen.outDir must be a non-empty string.");
  }
  // P1: the codegen tree is a BUILD artifact; it must never live under the `.ever/` fact namespace.
  const normalized = outDir.replace(/\\/g, "/");
  if (normalized.split("/").some((part) => part.trim().toLowerCase() === ".ever")) {
    throw new EveConfigError(
      `runtime.eve.codegen.outDir "${outDir}" must NOT be under .ever/ — generated code is a ` +
        `build artifact, never a fact (P1). Use a gitignored ever.output/-class dir.`,
    );
  }
  return Object.freeze({ outDir });
}

/** The recognized Eve inbound-channel names (mirrors {@link EVE_CHANNEL_NAMES}; the integration's set). */
const EVE_CHANNEL_NAME_SET: ReadonlySet<string> = new Set(SUPPORTED_CHANNELS);

/** The recognized connection kinds (MCP client / OpenAPI spec). */
const CONNECTION_KINDS: ReadonlySet<string> = new Set<string>(["mcp", "openapi"]);

/** Parse + validate the optional `channels` allow-list (unknown names are rejected). */
function parseChannels(value: unknown): readonly EveChannelName[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new EveConfigError("runtime.eve.channels must be an array of channel names when set.");
  }
  const names = value.map((entry) => {
    if (typeof entry !== "string" || !EVE_CHANNEL_NAME_SET.has(entry)) {
      throw new EveConfigError(
        `runtime.eve.channels entry "${String(entry)}" is not a supported inbound channel.`,
      );
    }
    return entry as EveChannelName;
  });
  return Object.freeze(names);
}

/** Parse + validate the optional `schedules` list (each a `{ name, cron }`; root-only, opt-in). */
function parseSchedules(value: unknown): readonly EveScheduleConfig[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new EveConfigError("runtime.eve.schedules must be an array of { name, cron } when set.");
  }
  const schedules = value.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      throw new EveConfigError(`runtime.eve.schedules[${index}] must be a { name, cron } object.`);
    }
    const raw = entry as Record<string, unknown>;
    const name = raw["name"];
    const cron = raw["cron"];
    if (typeof name !== "string" || name.trim() === "") {
      throw new EveConfigError(`runtime.eve.schedules[${index}].name must be a non-empty string.`);
    }
    if (typeof cron !== "string" || cron.trim() === "") {
      throw new EveConfigError(`runtime.eve.schedules[${index}].cron must be a non-empty string.`);
    }
    const timezone = raw["timezone"];
    if (timezone === undefined) return Object.freeze({ name, cron });
    if (typeof timezone !== "string" || !timezone.trim() || timezone.length > 128 || /^[+-]/.test(timezone)) {
      throw new EveConfigError(`runtime.eve.schedules[${index}].timezone must be a named time zone.`);
    }
    try {
      const zone = new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
      return Object.freeze({ name, cron, timezone: zone });
    } catch {
      throw new EveConfigError(`runtime.eve.schedules[${index}].timezone must be a named time zone.`);
    }
  });
  return Object.freeze(schedules);
}

/** Parse + validate the optional `connections` list (each a `{ name, kind }`; unknown kind ⇒ loud). */
function parseConnections(value: unknown): readonly EveConnectionDescriptor[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new EveConfigError("runtime.eve.connections must be an array of { name, kind } when set.");
  }
  const connections = value.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      throw new EveConfigError(`runtime.eve.connections[${index}] must be a { name, kind } object.`);
    }
    const raw = entry as Record<string, unknown>;
    const name = raw["name"];
    const kind = raw["kind"];
    if (typeof name !== "string" || name.trim() === "") {
      throw new EveConfigError(`runtime.eve.connections[${index}].name must be a non-empty string.`);
    }
    if (typeof kind !== "string" || !CONNECTION_KINDS.has(kind)) {
      throw new EveConfigError(
        `runtime.eve.connections[${index}].kind "${String(kind)}" is not a valid connection kind ` +
          `(expected mcp | openapi).`,
      );
    }
    return Object.freeze({ name, kind: kind as EveConnectionDescriptor["kind"] });
  });
  return Object.freeze(connections);
}

/**
 * Parse + validate the merged `runtime.eve` options into a typed {@link EveConfig}, applying OSS-first
 * defaults (mode `subprocess`, sandbox `just-bash`, commit `false`). The snake-cased ever.yml key
 * `commit_generated` maps to the camel `commitGenerated`. Secrets are referenced by NAME only; this
 * parser validates the `runtime.eve` block ONLY — it never resolves a credential value (NFR-002).
 */
export function parseEveConfig(options: Record<string, unknown>): EveConfig {
  // TODO(CL-1, docs/specs/043-plugin-runtime-eve/research.md "Where run-mode lives" / Decision 6):
  //   run-mode default = `subprocess`; the `eve dev` watch variant is a development-only opt-in
  //   carried as `EveServiceConfig.dev` (service/supervise.ts), not a fourth run-mode here. Revisit
  //   only if the seam ever needs a distinct first-class `dev` mode. Resolved into FR-008.
  const mode = (options["mode"] as EveRunMode | undefined) ?? "subprocess";
  if (!RUN_MODES.has(mode)) {
    throw new EveConfigError(
      `runtime.eve.mode "${String(options["mode"])}" is not a valid run mode ` +
        `(expected subprocess | attach | remote).`,
    );
  }

  const localPort = options["localPort"];
  if (localPort !== undefined && (mode !== "subprocess" || typeof localPort !== "number" ||
      !Number.isInteger(localPort) || localPort < 1024 || localPort > 65535)) {
    throw new EveConfigError("runtime.eve.localPort requires subprocess mode and an integer from 1024 to 65535.");
  }

  const sandbox = (options["sandbox"] as EveSandboxBackend | undefined) ?? "just-bash";
  if (!SANDBOX_BACKENDS.has(sandbox)) {
    throw new EveConfigError(
      `runtime.eve.sandbox "${String(options["sandbox"])}" is not a valid sandbox backend ` +
        `(expected just-bash | docker | microsandbox | custom | vercel).`,
    );
  }

  const commitRaw = options["commit_generated"];
  if (commitRaw !== undefined && typeof commitRaw !== "boolean") {
    throw new EveConfigError("runtime.eve.commit_generated must be a boolean when set.");
  }
  const commitGenerated = commitRaw === true;

  const eveVersion = optionalString(options, "eveVersion");
  if (eveVersion !== undefined && eveVersion.trim() === "") {
    throw new EveConfigError("runtime.eve.eveVersion must be a non-empty pinned version when set.");
  }

  const codegen = parseCodegen(options["codegen"]);
  const baseUrlSecretName = optionalString(options, "baseUrlSecretName") ?? DEFAULT_BASE_URL_SECRET;
  assertNoInlineSecret(baseUrlSecretName, "runtime.eve.baseUrlSecretName");

  const channels = parseChannels(options["channels"]);
  const schedules = parseSchedules(options["schedules"]);
  const connections = parseConnections(options["connections"]);

  const config: EveConfig = {
    mode,
    ...(localPort === undefined ? {} : { localPort }),
    sandbox,
    commitGenerated,
    ...(eveVersion === undefined ? {} : { eveVersion }),
    ...(codegen === undefined ? {} : { codegen }),
    baseUrlSecretName,
    ...(channels === undefined ? {} : { channels }),
    ...(schedules === undefined ? {} : { schedules }),
    ...(connections === undefined ? {} : { connections }),
  };
  return Object.freeze(config);
}
