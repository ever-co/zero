/**
 * @ever-zero/ever-one — the framework's client of Ever One, the hosted Ever Zero platform (Ever One parity
 * R108; spec 009 §5).
 *
 *   - **Host config** (`./host`): which Ever One — `--host` → `EVER_ONE_HOST` → the last login's
 *     host → `one-app.ever.co`; https always, http only for loopback.
 *   - **The stored login** (`./credentials`): the API key `0 login` minted, per host, in
 *     `<EVER_CONFIG_DIR | ~/.ever>/credentials.json` (owner-only), with `EVER_ONE_TOKEN` winning for
 *     CI. Never in a data repo, never in `ever.yml` (Principles 1, 9).
 *   - **The `/v1` client** (`./client`): typed calls for whoami, projects + settings, deployments,
 *     secrets, logs and domains over an injectable `fetch`, with a typed error vocabulary
 *     (`./errors`) that tells "signed out" apart from "forbidden".
 *
 * Vendor-free (no SDK): the platform IS the vendor, and its API is plain JSON over HTTPS.
 */

export {
  DEFAULT_EVER_ONE_HOST,
  EVER_ONE_HOST_ENV,
  InsecureHostError,
  InvalidHostError,
  hostOrigin,
  isLoopbackHostname,
  resolveHost,
  tokenRefFor,
} from "./host.js";
export type { ResolveHostInput } from "./host.js";

export {
  EVER_CONFIG_DIR_ENV,
  EVER_ONE_TOKEN_ENV,
  CREDENTIALS_FILE,
  configDir,
  CredentialsFileError,
  fileCredentialStore,
  memoryCredentialStore,
  resolveSession,
} from "./credentials.js";
export type {
  EverOneSession,
  CredentialStore,
  FileCredentialStoreOptions,
  ResolveSessionInput,
  StoredLogin,
} from "./credentials.js";

export { createEverOneClient } from "./client.js";
export type { EverOneClient, EverOneClientOptions, FetchLike } from "./client.js";

export {
  EverOneApiError,
  EverOneNotLoggedInError,
  EverOneSignedOutError,
  isNotFound,
  isSignedOut,
} from "./errors.js";

export { TERMINAL_DEPLOYMENT_STATUSES } from "./types.js";
export type {
  CreateDeploymentInput,
  CurrentDeployment,
  Deployment,
  DeploymentPage,
  DeploymentStatus,
  Domain,
  DomainMirrorResult,
  LogPage,
  LogRecord,
  LogsQuery,
  Project,
  ProjectSettings,
  Provisioning,
  RollbackInput,
  SecretList,
  SecretMeta,
  WhoAmI,
  WhoAmIProject,
} from "./types.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.1.0";
