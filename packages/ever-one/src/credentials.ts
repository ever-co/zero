/**
 * @ever-zero/ever-one — the stored login: the Ever One API key `0 login` minted, kept per host
 * (Ever One parity R108, spec 009 §5.3).
 *
 * WHERE: `<config dir>/credentials.json`, the config dir being `EVER_CONFIG_DIR` when set, else
 * `~/.ever` (the same per-user dir the console profiles use). Never inside a data repo and never in
 * `ever.yml` — the repo stays FACTS, and a secret is only ever referenced by name (Principles 1, 9).
 *
 * HOW: one JSON document `{ version: 1, defaultHost?, hosts: { <origin>: StoredLogin } }`, written
 * atomically (temp file + rename) with owner-only permissions (dir 0700, file 0600 on POSIX; on
 * Windows the file inherits the user profile's ACL). A future OS-keychain store slots in behind the
 * same {@link CredentialStore} interface.
 *
 * PRECEDENCE when a caller needs a token ({@link resolveSession}): `EVER_ONE_TOKEN` (CI: a key kept
 * as a CI secret) → the stored login for the resolved host → none (the caller reports "run `0 login`").
 */

import { constants as fsConstants } from "node:fs";
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { EVER_ONE_HOST_ENV, DEFAULT_EVER_ONE_HOST, hostOrigin, resolveHost } from "./host.js";

/** The environment variable that overrides the config dir (tests, CI sandboxes). */
export const EVER_CONFIG_DIR_ENV = "EVER_CONFIG_DIR";

/** The environment variable a CI job sets to an Ever One API key (wins over the stored login). */
export const EVER_ONE_TOKEN_ENV = "EVER_ONE_TOKEN";

/** The credentials file name inside the config dir. */
export const CREDENTIALS_FILE = "credentials.json";

/** One stored login: the API key + what Ever One said about it. Never logged, never in ever.yml. */
export interface StoredLogin {
  /** The API key (`one_<prefix>_<secret>`). */
  readonly token: string;
  /** The token type (`Bearer`). */
  readonly tokenType: string;
  /** The approved scopes (`project:read project:deploy …`) — the approver may have dropped some. */
  readonly scopes: readonly string[];
  /** When the key expires (ISO-8601), when known. */
  readonly expiresAt?: string;
  /** The workspace the key is bound to (a key acts in exactly one workspace). */
  readonly workspace?: { readonly id: string; readonly slug: string; readonly name?: string };
  /** Who signed in (display only). */
  readonly user?: { readonly id: string; readonly handle?: string; readonly displayName?: string };
  /** When this login was saved (ISO-8601). */
  readonly savedAt: string;
}

/** The persisted document. */
interface CredentialsDoc {
  readonly version: 1;
  readonly defaultHost?: string;
  readonly hosts: Readonly<Record<string, StoredLogin>>;
}

/** Where logins are kept. The file store is the shipped default; tests use the in-memory one. */
export interface CredentialStore {
  /** The stored login for a host origin, or `undefined`. */
  get(host: string): Promise<StoredLogin | undefined>;
  /** Save (replace) the login for a host origin and make it the default host. */
  set(host: string, login: StoredLogin): Promise<void>;
  /** Forget a host's login; resolves `true` when one was removed. */
  delete(host: string): Promise<boolean>;
  /** The default host origin (the last login), if any. */
  defaultHost(): Promise<string | undefined>;
  /** Every host origin with a stored login. */
  hosts(): Promise<readonly string[]>;
  /**
   * OPTIONAL: throw when a later `set` would fail (e.g. a corrupt or unreadable file) — `0 login`
   * calls it BEFORE the device flow, so a minted key is never thrown away.
   */
  assertWritable?(): Promise<void>;
}

/** The config dir: `EVER_CONFIG_DIR`, else `~/.ever`. */
export function configDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const override = env[EVER_CONFIG_DIR_ENV]?.trim();
  return override !== undefined && override.length > 0 ? override : join(homedir(), ".ever");
}

const EMPTY_DOC: CredentialsDoc = { version: 1, hosts: {} };

/**
 * Raised when the credentials file exists but cannot be read or parsed. A WRITE refuses to proceed
 * (it would otherwise replace the file and lose every other host's login); a read treats it as empty.
 */
export class CredentialsFileError extends Error {
  readonly code = "credentials-file-unreadable" as const;
  constructor(readonly file: string, readonly cause_: unknown) {
    super(
      `cannot read the Ever One credentials file ${file} (${String((cause_ as Error)?.message ?? cause_)}); ` +
        "fix its permissions, or move it aside and run `0 login` again",
    );
    this.name = "CredentialsFileError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Parse the document strictly; throws on JSON that is not a credentials document. */
function parseDocStrict(text: string): CredentialsDoc {
  const raw = JSON.parse(text) as unknown;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not a credentials document");
  return parseDoc(raw);
}

/** Normalise a parsed document: keep well-formed logins only. */
function parseDoc(raw: unknown): CredentialsDoc {
  if (raw === null || typeof raw !== "object") return EMPTY_DOC;
  const o = raw as Record<string, unknown>;
  const hostsRaw = o["hosts"];
  const hosts: Record<string, StoredLogin> = {};
  if (hostsRaw !== null && typeof hostsRaw === "object") {
    for (const [host, v] of Object.entries(hostsRaw as Record<string, unknown>)) {
      const login = v as Partial<StoredLogin> | null;
      if (login && typeof login.token === "string" && login.token.length > 0) {
        hosts[host] = {
          token: login.token,
          tokenType: typeof login.tokenType === "string" ? login.tokenType : "Bearer",
          scopes: Array.isArray(login.scopes) ? login.scopes.filter((s): s is string => typeof s === "string") : [],
          ...(typeof login.expiresAt === "string" ? { expiresAt: login.expiresAt } : {}),
          ...(login.workspace && typeof login.workspace === "object" ? { workspace: login.workspace } : {}),
          ...(login.user && typeof login.user === "object" ? { user: login.user } : {}),
          savedAt: typeof login.savedAt === "string" ? login.savedAt : new Date(0).toISOString(),
        };
      }
    }
  }
  const defaultHost = typeof o["defaultHost"] === "string" ? o["defaultHost"] : undefined;
  return { version: 1, hosts, ...(defaultHost !== undefined ? { defaultHost } : {}) };
}

/** A transient Windows rename failure (antivirus / indexer briefly holding the file). */
function isTransientFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EPERM" || code === "EBUSY" || code === "EACCES";
}

/** Options for {@link fileCredentialStore}. */
export interface FileCredentialStoreOptions {
  /** The config dir (default {@link configDir}). */
  readonly dir?: string;
}

/**
 * The shipped store: `<config dir>/credentials.json`, owner-only, written atomically. Reads are
 * lenient (a corrupt file reads as empty); writes replace the whole document.
 */
export function fileCredentialStore(opts: FileCredentialStoreOptions = {}): CredentialStore {
  const file = join(opts.dir ?? configDir(), CREDENTIALS_FILE);

  /**
   * Load the document. LENIENT for reads (anything unreadable is an empty store); STRICT before a
   * write: only a missing file is empty — an unreadable or corrupt one throws
   * {@link CredentialsFileError} rather than be silently replaced (which would lose other hosts).
   */
  async function load(strict = false): Promise<CredentialsDoc> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT" || !strict) return EMPTY_DOC;
      throw new CredentialsFileError(file, err);
    }
    try {
      return parseDocStrict(text);
    } catch (err) {
      if (!strict) return EMPTY_DOC;
      throw new CredentialsFileError(file, err);
    }
  }

  async function save(doc: CredentialsDoc): Promise<void> {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(doc, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      // `mode` applies only on create; chmod again so a pre-existing umask can never widen it.
      await chmod(tmp, 0o600).catch(() => undefined);
      // Windows: an antivirus/indexer can hold the target for a moment — retry a transient failure.
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmp, file);
          return;
        } catch (err) {
          if (attempt >= 4 || !isTransientFsError(err)) throw err;
          await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        }
      }
    } finally {
      // Never leave a temp copy of the key behind (a no-op after a successful rename).
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  return {
    async get(host) {
      return (await load()).hosts[host];
    },
    async set(host, login) {
      const doc = await load(true);
      await save({ version: 1, defaultHost: host, hosts: { ...doc.hosts, [host]: login } });
    },
    async delete(host) {
      const doc = await load(true);
      if (doc.hosts[host] === undefined) return false;
      const hosts = { ...doc.hosts };
      delete hosts[host];
      // Logging out of the DEFAULT host clears the default — later calls fall back to EVER_ONE_HOST /
      // one-app.ever.co instead of quietly targeting some other stored host.
      const nextDefault = doc.defaultHost === host ? undefined : doc.defaultHost;
      if (Object.keys(hosts).length === 0) {
        for (let attempt = 0; ; attempt++) {
          try {
            await rm(file, { force: true });
            return true;
          } catch (err) {
            if (attempt >= 4 || !isTransientFsError(err)) throw err;
            await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
          }
        }
      }
      await save({ version: 1, hosts, ...(nextDefault !== undefined ? { defaultHost: nextDefault } : {}) });
      return true;
    },
    async defaultHost() {
      return (await load()).defaultHost;
    },
    async hosts() {
      return Object.keys((await load()).hosts);
    },
    async assertWritable() {
      // Readable + parseable (a corrupt file is never overwritten) …
      await load(true);
      // … AND writable: the directory takes a new file (a probe, removed at once — the real save writes
      // a temp file there and renames it), and an existing file is not read-only.
      const dir = dirname(file);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const probe = join(dir, `.write-probe.${process.pid}.${Date.now()}`);
      try {
        await writeFile(probe, "", { mode: 0o600 });
      } finally {
        await rm(probe, { force: true }).catch(() => undefined);
      }
      await access(file, fsConstants.W_OK).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
      });
    },
  };
}

/** An in-memory store (tests, and hosts that keep the key elsewhere). */
export function memoryCredentialStore(initial: Readonly<Record<string, StoredLogin>> = {}): CredentialStore {
  const hosts = new Map<string, StoredLogin>(Object.entries(initial));
  let defaultHost: string | undefined = Object.keys(initial)[0];
  return {
    async get(host) {
      return hosts.get(host);
    },
    async set(host, login) {
      hosts.set(host, login);
      defaultHost = host;
    },
    async delete(host) {
      const had = hosts.delete(host);
      if (defaultHost === host) defaultHost = undefined;
      return had;
    },
    async defaultHost() {
      return defaultHost;
    },
    async hosts() {
      return [...hosts.keys()];
    },
  };
}

/** A usable Ever One session: where to call and with which key. */
export interface EverOneSession {
  /** The host origin (`https://one-app.ever.co`). */
  readonly host: string;
  /** The API key. */
  readonly token: string;
  /** Where the key came from — `env` (`EVER_ONE_TOKEN`) or `store` (the last `0 login`). */
  readonly source: "env" | "store";
  /** The stored login's details, when the key came from the store. */
  readonly login?: StoredLogin;
}

/** Inputs to {@link resolveSession}. */
export interface ResolveSessionInput {
  /** An explicit host (a `--host` flag). */
  readonly host?: string | undefined;
  /** The environment (default `process.env`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The store (default the file store under {@link configDir} of `env`). */
  readonly store?: CredentialStore;
}

/**
 * Resolve the session a hosted call should use, or `null` when there is no key. The host follows
 * {@link resolveHost} (with the stored default host as its third rung). The key is never sent to a
 * host it was not meant for:
 *   - `EVER_ONE_TOKEN` is used only for ITS host — `EVER_ONE_HOST` when set, else one-app.ever.co — so
 *     an explicit `--host` or a stored default elsewhere never receives the CI key;
 *   - otherwise the stored login FOR THE RESOLVED HOST (a key minted by that host).
 * Throws `InvalidHostError` / `InsecureHostError` for a bad host value.
 */
export async function resolveSession(input: ResolveSessionInput = {}): Promise<EverOneSession | null> {
  const env = input.env ?? process.env;
  const store = input.store ?? fileCredentialStore({ dir: configDir(env) });
  const host = resolveHost({ explicit: input.host, env, storedDefault: await store.defaultHost() });
  const fromEnv = env[EVER_ONE_TOKEN_ENV]?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0) {
    const envHost = env[EVER_ONE_HOST_ENV]?.trim();
    const tokenHost = hostOrigin(envHost !== undefined && envHost.length > 0 ? envHost : DEFAULT_EVER_ONE_HOST);
    if (tokenHost === host) return { host, token: fromEnv, source: "env" };
  }
  const login = await store.get(host);
  return login !== undefined ? { host, token: login.token, source: "store", login } : null;
}
