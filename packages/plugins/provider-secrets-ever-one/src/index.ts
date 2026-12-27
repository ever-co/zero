/**
 * @ever-zero/provider-secrets-ever-one — Ever One's secret store behind `SecretsProviderRef`
 * (`'ever.secrets'`), so a LOCAL `0 env` / `0 secret` reads and manages the secrets of a project
 * hosted on Ever One (Ever One parity R104; 051-secrets-providers FR-002/FR-004/FR-008).
 *
 * Selected by `ever.yml` `secrets: { provider: ever-one }` (the `0` CLI also accepts the package
 * name). Named `-ever-one` so it never clashes with the framework's LOCAL sealed store
 * (`@ever-zero/provider-secrets-ever`, `secrets.provider: ever`).
 *
 *   - `list` / `has`   — `GET /v1/secrets?project=&environment=`: NAMES + metadata only, never a value.
 *   - `set` / `delete` — `PUT` / `DELETE /v1/secrets` (needs a key with `project:deploy`).
 *   - `get`            — a VALUE, by name. Ever One exports values only to roles allowed to
 *     (`secrets:manage` — admin/owner) and only through the project's settings with `resolve=1`,
 *     which resolves the `secret:NAME` handles `ever.yml` declares. So `get(NAME)` finds the env
 *     variable whose reference is `secret:NAME` and returns its resolved value. When the role or the
 *     key's scopes (`0 login --scope project:secrets`) do not allow export, or no `ever.yml` handle
 *     references the name, `get` reports the value as NOT READABLE HERE (the write-only state — the
 *     secret exists, it is just not exportable to this caller), never a fabricated value.
 *
 * Scope: `SecretsScope.project` → the Ever One project SLUG (default `ever.yml` `link.project`);
 * `SecretsScope.environment` → the Ever One environment (default `development`). The key is
 * `EVER_ONE_TOKEN` (for its host) or the stored `0 login`, resolved LAZILY on first use.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { SecretsProviderRef, definePlugin } from "@ever-zero/plugin";
import type { SecretsMeta, SecretsProvider, SecretsScope } from "@ever-zero/plugin";
import {
  EverOneApiError,
  EverOneNotLoggedInError,
  createEverOneClient,
  isSignedOut,
  resolveHost,
  resolveSession,
  type EverOneClient,
  type EverOneSession,
  type CredentialStore,
  type FetchLike,
  type ProjectSettings,
} from "@ever-zero/ever-one";
import { parse as parseYaml } from "yaml";

/** The selection id (`secrets.provider: ever-one`) and the token every secrets backend competes for. */
export const EVER_ONE_SECRETS_BACKEND = {
  selectionId: "ever-one",
  providesToken: "ever.secrets",
  accessTokenName: "EVER_ONE_TOKEN",
  capabilities: {
    canGet: true,
    canList: true,
    canSet: true,
    canDelete: true,
    scopes: ["project", "environment"],
  },
} as const;

/** The plugin's manifest mirror (package.json `ever` block). */
export const EVER_ONE_SECRETS_MANIFEST = {
  name: "@ever-zero/provider-secrets-ever-one",
  provides: ["ever.secrets"],
  needs: { secrets: ["EVER_ONE_TOKEN"], net: ["one-app.ever.co"] },
} as const;

/** The environment a scope-less call addresses (Ever One's own default for settings). */
export const DEFAULT_SECRETS_ENVIRONMENT = "development";

/**
 * The value exists on Ever One but is not readable by this caller — the role lacks
 * `secrets:manage`, the key lacks `project:secrets`, or no `ever.yml` handle references it.
 * Carries the kernel's `write-only-backend` reason so `0 secret get` / `0 env` report the honest
 * "set there; not readable here" state instead of a value.
 */
export class EverOneSecretNotExportableError extends Error {
  readonly reason = "write-only-backend" as const;
  constructor(readonly secretName: string, readonly why: "forbidden" | "not-referenced" | "backend-unreadable") {
    super(
      why === "forbidden"
        ? `secret "${secretName}" is on Ever One, but this key may not export values — that needs an admin/owner ` +
            "role and a key with the project:secrets scope (`0 login --scope project:secrets`)"
        : why === "backend-unreadable"
          ? `secret "${secretName}" lives in a write-only backend on Ever One (e.g. GitHub Actions secrets) — its value cannot be read back`
          : `secret "${secretName}" is on Ever One, but only secrets that ever.yml references (\`secret:${secretName}\`) ` +
            "can be read locally — add the reference, or read it on Ever One",
    );
    this.name = "EverOneSecretNotExportableError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The repo is not linked to an Ever One project and the call named none. */
export class EverOneSecretsNoProjectError extends Error {
  readonly reason = "not-provisioned" as const;
  constructor() {
    super("no Ever One project: link the repo (`0 link --project <slug>`) or pass a project scope");
    this.name = "EverOneSecretsNoProjectError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Options for {@link createEverOneSecretsProvider}. */
export interface EverOneSecretsProviderOptions {
  /** The data repo whose `ever.yml` `link.project` is the default project (default `process.cwd()`). */
  readonly cwd?: string;
  /** The default project slug (overrides `link.project`). */
  readonly project?: string;
  /** The default environment (default `development`). */
  readonly environment?: string;
  /** A ready session (skips host/credential resolution). */
  readonly session?: Pick<EverOneSession, "host" | "token">;
  readonly host?: string;
  readonly store?: CredentialStore;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: FetchLike;
}

/** The full provider shape (every member implemented). */
export interface EverOneSecretsProvider extends Required<Pick<SecretsProvider, "list" | "set" | "delete">> {
  get(name: string, scope?: SecretsScope): Promise<string | undefined>;
  has(name: string, scope?: SecretsScope): Promise<boolean>;
}

/** Read `ever.yml` `link.project` (data, never executed); `undefined` when absent/unreadable. */
async function linkedProject(cwd: string): Promise<string | undefined> {
  try {
    const doc = parseYaml(await readFile(join(cwd, "ever.yml"), "utf8")) as { link?: { project?: unknown } } | null;
    const p = doc?.link?.project;
    return typeof p === "string" && p.length > 0 ? p : undefined;
  } catch {
    return undefined;
  }
}

const HANDLE_RE = /^secret:(.+)$/;

/**
 * A backend that cannot hand values back (e.g. GitHub Actions secrets). Ever One's settings route
 * wraps it as **400 `invalid`** with a `backend-unsupported: …` / `backend-token-unavailable: …`
 * detail; a bare `backend-unsupported` problem kind is accepted too.
 */
function isBackendUnreadable(err: unknown): boolean {
  if (!(err instanceof EverOneApiError)) return false;
  if (err.kind === "backend-unsupported") return true;
  return err.status === 400 && /^backend-(unsupported|token-unavailable)\b/.test(err.detail);
}

/**
 * Build the provider. LAZY: the session and the project are resolved on the first operation, so
 * constructing it (e.g. at kernel boot) never reads a file or a key; a missing login surfaces as
 * `EverOneNotLoggedInError` from the call that needed it.
 */
export function createEverOneSecretsProvider(opts: EverOneSecretsProviderOptions = {}): EverOneSecretsProvider {
  const cwd = opts.cwd ?? process.cwd();
  let clientPromise: Promise<EverOneClient> | undefined;
  /** The env REFERENCES per `project|env` (no values), fetched once per provider lifetime. */
  const refsCache = new Map<string, Promise<Record<string, string>>>();
  /** The resolved VALUES per `project|env` — fetched only when a referenced name is asked for. */
  const valuesCache = new Map<string, Promise<Record<string, string>>>();
  /** The secret names per `project|env` (for `has` / the not-referenced check), fetched once. */
  const namesCache = new Map<string, Promise<readonly SecretsMeta[]>>();

  function client(): Promise<EverOneClient> {
    if (clientPromise === undefined) {
      clientPromise = (async () => {
        const session =
          opts.session ??
          (await resolveSession({
            ...(opts.host !== undefined ? { host: opts.host } : {}),
            env: opts.env ?? process.env,
            ...(opts.store !== undefined ? { store: opts.store } : {}),
          }));
        if (session === null) {
          throw new EverOneNotLoggedInError(resolveHost({ ...(opts.host !== undefined ? { explicit: opts.host } : {}), env: opts.env ?? process.env }));
        }
        return createEverOneClient({
          baseUrl: session.host,
          token: session.token,
          ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
        });
      })().catch((err: unknown) => {
        clientPromise = undefined; // a later call (after `0 login`) may succeed
        throw err;
      });
    }
    return clientPromise;
  }

  async function scoped(scope?: SecretsScope): Promise<{ project: string; environment: string }> {
    const project = scope?.project ?? opts.project ?? (await linkedProject(cwd));
    if (project === undefined) throw new EverOneSecretsNoProjectError();
    return { project, environment: (scope?.environment as string | undefined) ?? opts.environment ?? DEFAULT_SECRETS_ENVIRONMENT };
  }

  /** Memoise a promise per key; a failure is NOT cached (a later call — e.g. after `0 login` — retries). */
  function once<T>(cache: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
    let hit = cache.get(key);
    if (hit === undefined) {
      hit = make();
      hit.catch(() => cache.delete(key));
      cache.set(key, hit);
    }
    return hit;
  }

  /** The env references (`NAME → secret:X | literal`): top-level env overlaid by the environment's. */
  function references(project: string, environment: string): Promise<Record<string, string>> {
    return once(refsCache, `${project}|${environment}`, async () => {
      const doc: ProjectSettings | null = await (await client()).projectSettings(project, { env: environment });
      return { ...(doc?.env ?? {}), ...(doc?.environments?.[environment]?.env ?? {}) };
    });
  }

  /**
   * The resolved values (`resolve=1`) — asked for only when a referenced name is wanted, so an
   * unrelated `get` never exports anything. A refusal is NOT cached (a re-login may lift it).
   */
  function resolvedValues(project: string, environment: string, name: string): Promise<Record<string, string>> {
    return once(valuesCache, `${project}|${environment}`, async () => {
      try {
        const doc = await (await client()).projectSettings(project, { env: environment, resolve: true });
        return { ...(doc?.env ?? {}) };
      } catch (err) {
        // Signed out stays signed out ("run `0 login`"); a role/scope refusal or a write-only backend is
        // the honest "set there, not readable here" state.
        if (isSignedOut(err)) throw err;
        if (err instanceof EverOneApiError && err.status === 403) throw new EverOneSecretNotExportableError(name, "forbidden");
        if (isBackendUnreadable(err)) throw new EverOneSecretNotExportableError(name, "backend-unreadable");
        throw err;
      }
    });
  }

  function names(scope?: SecretsScope): Promise<readonly SecretsMeta[]> {
    return scoped(scope).then(({ project, environment }) =>
      once(namesCache, `${project}|${environment}`, async () => {
        const list = await (await client()).listSecrets({ project, environment });
        return list.secrets
          .filter((s) => s.environment === environment)
          .map((s) => ({
            name: s.name,
            ...(s.updated_at !== undefined ? { updatedAt: s.updated_at } : {}),
            scope: { project, environment: s.environment },
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }),
    );
  }

  function forget(): void {
    refsCache.clear();
    valuesCache.clear();
    namesCache.clear();
  }

  async function hasName(name: string, scope?: SecretsScope): Promise<boolean> {
    return (await names(scope)).some((m) => m.name === name);
  }

  return {
    list: (scope) => names(scope),
    has: (name, scope) => hasName(name, scope),
    async get(name, scope) {
      const { project, environment } = await scoped(scope);
      const refs = await references(project, environment);
      const keys = Object.entries(refs)
        .filter(([, ref]) => HANDLE_RE.exec(ref)?.[1] === name)
        .map(([k]) => k);
      if (keys.length === 0) {
        // Not referenced by ever.yml: Ever One cannot export it to a key — honest, never fabricated.
        if (await hasName(name, scope)) throw new EverOneSecretNotExportableError(name, "not-referenced");
        return undefined;
      }
      const values = await resolvedValues(project, environment, name);
      for (const k of keys) {
        const v = values[k];
        if (typeof v === "string" && v !== `secret:${name}`) return v; // still the handle ⇒ no value
      }
      return undefined;
    },
    async set(name, value, scope) {
      const { project, environment } = await scoped(scope);
      await (await client()).putSecret({ project, environment, name, value });
      forget();
    },
    async delete(name, scope) {
      const { project, environment } = await scoped(scope);
      await (await client()).deleteSecret({ project, environment, name });
      forget();
    },
  };
}

/** The plugin: provides the Ever One backend behind `SecretsProviderRef` (lazy — boot reads nothing). */
const everOneSecretsPlugin = definePlugin({
  name: EVER_ONE_SECRETS_MANIFEST.name,
  provides: [
    {
      ref: SecretsProviderRef,
      impl: () => createEverOneSecretsProvider({ cwd: process.cwd() }),
    },
  ],
});

export default everOneSecretsPlugin;
export { everOneSecretsPlugin };

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.1.0";
