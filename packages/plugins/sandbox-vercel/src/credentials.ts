/**
 * Vercel Sandbox credential resolution — typed-pending when creds are absent (026 FR-005, NFR-005).
 * @ever-zero/plugin-sandbox-vercel · src/credentials.ts
 *
 * `@vercel/sandbox` needs a `{ token, teamId, projectId }` triple to create a real Firecracker microVM
 * (the token alone is not enough — the team + project scope the run). This module resolves that triple
 * from the environment and reports, in a TYPED way, whether the host is provisioned. When creds are
 * absent the host does NOT fake a run — it reports `provisioned: false` and the seam throws the typed
 * {@link SandboxNotProvisionedError} so the caller degrades to the creds-free bounded default
 * (@ever-zero/core's `node:vm` sandbox) rather than treating a non-run as a success (Constitution P6).
 *
 * No secret value is hard-coded here; it reads `process.env` only and never logs a value.
 */

/** The credential triple `@vercel/sandbox` needs to create a real microVM (FR-005). */
export interface VercelSandboxCredentials {
  readonly token: string;
  readonly teamId: string;
  readonly projectId: string;
}

/** The env var names the credentials are read from (the documented Vercel names). */
export const VERCEL_CRED_ENV = Object.freeze({
  token: "VERCEL_TOKEN",
  teamId: "VERCEL_TEAM_ID",
  projectId: "VERCEL_PROJECT_ID",
});

/**
 * Resolve the Vercel Sandbox credentials from the environment (or an injected `env` map for tests).
 * Returns the triple ONLY when ALL three are present + non-empty; otherwise `undefined` (typed-pending —
 * the host is not provisioned). Never throws, never logs a value.
 */
export function resolveVercelCredentials(
  env: Readonly<Record<string, string | undefined>> = process.env,
): VercelSandboxCredentials | undefined {
  const token = env[VERCEL_CRED_ENV.token]?.trim();
  const teamId = env[VERCEL_CRED_ENV.teamId]?.trim();
  const projectId = env[VERCEL_CRED_ENV.projectId]?.trim();
  if (token && teamId && projectId) {
    return { token, teamId, projectId };
  }
  return undefined;
}

/** Which credential names are MISSING (for a precise typed-pending diagnostic; never a value). */
export function missingVercelCredentials(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const missing: string[] = [];
  if (!env[VERCEL_CRED_ENV.token]?.trim()) missing.push(VERCEL_CRED_ENV.token);
  if (!env[VERCEL_CRED_ENV.teamId]?.trim()) missing.push(VERCEL_CRED_ENV.teamId);
  if (!env[VERCEL_CRED_ENV.projectId]?.trim()) missing.push(VERCEL_CRED_ENV.projectId);
  return missing;
}

/** Whether the host is fully provisioned (all creds present) — the live-run precondition (FR-005). */
export function isVercelSandboxProvisioned(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return resolveVercelCredentials(env) !== undefined;
}
