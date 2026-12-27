/**
 * `0 login` — sign in to Ever One (one-app.ever.co, or a configured host) with the OAuth device grant
 * (RFC 8628) and keep the API key it mints (FR-026; Ever One parity R23/R108, spec 009 §5).
 * Read-only w.r.t. the data repo: the key is kept per host in the owner-only credential store
 * (`EVER_CONFIG_DIR | ~/.ever`), referenced by name — never in ever.yml (Principle 9).
 *
 * The host is `--host`, else `EVER_ONE_HOST`, else the last login's host, else `one-app.ever.co`;
 * https always (only loopback may be http). The scopes are `project:read project:deploy
 * github:token` plus any `--scope` (e.g. `project:secrets` to read secret values locally); the
 * approver may untick some, and the APPROVED set is what is stored and reported.
 */

import { Flags } from "@oclif/core";
import {
  createEverOneClient,
  hostOrigin,
  resolveHost,
  tokenRefFor,
  type StoredLogin,
  type WhoAmI,
} from "@ever-zero/ever-one";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import {
  DEFAULT_LOGIN_SCOPES,
  runDeviceLogin,
  type DeviceLoginOptions,
  type DeviceLoginResult,
} from "../ops/device-login.js";
import { credentialsErrorCode, storeFor, type EverOneDeps } from "../ops/ever-one-session.js";

export default class Login extends EverCommand {
  static override summary = "Sign in to Ever One (one-app.ever.co or a configured host).";
  static override description =
    "Runs the OAuth device flow against the host: prints a verification URL + code to complete in " +
    "a browser (a one-shot verb never prompts — FR-002), then keeps the API key Ever One mints in " +
    "the owner-only credential store, per host, referenced by name — never in ever.yml " +
    "(Principle 9). The host is --host, else EVER_ONE_HOST, else the last login's host, else " +
    "one-app.ever.co. Requests project:read project:deploy github:token; add --scope project:secrets " +
    "for secret values (read locally by @ever-zero/provider-secrets-ever-one). In CI (CI set) the device " +
    "flow cannot be completed, so the verb reports `pending` with a hint: use EVER_ONE_TOKEN there.";
  static override examples = [
    "0 login",
    "0 login --host one.example.com",
    "0 login --scope project:secrets",
  ];
  static override flags = {
    host: Flags.string({
      description: "the Ever One host (default: EVER_ONE_HOST, the last login's host, then one-app.ever.co)",
    }),
    scope: Flags.string({
      description: "an extra scope to request (repeatable), e.g. project:secrets",
      multiple: true,
    }),
  };

  /** The shipped live-flow deps (the global fetch + a real timer); compared by identity for the CI rule. */
  static readonly LIVE_DEPS: Omit<DeviceLoginOptions, "host" | "onPrompt" | "scopes"> = Object.freeze({});

  protected override requiresBoot = false;

  protected async oneShot(_ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Login);
    const store = storeFor(this.everOneDeps);

    let host: string;
    try {
      host =
        flags.host !== undefined
          ? hostOrigin(flags.host)
          : resolveHost({ env: this.everOneDeps.env ?? process.env, storedDefault: await store.defaultHost() });
    } catch (err) {
      return this.fail({ error: "invalid-host", host: flags.host ?? null, message: String(err) }, 2);
    }

    // A host may switch the live flow OFF (`loginDeps = null`) — the verb then reports the pending
    // state without touching the network (the earlier creds-free default, kept as a seam).
    const deps = this.loginDeps;
    if (deps === null) {
      return this.ok({ phase: "login", host, verificationUrl: null, status: "pending" });
    }
    // CI is non-interactive: nobody can confirm a device code there, and polling would hold the job
    // for up to 15 minutes. The SHIPPED flow therefore reports `pending` with the CI recipe instead
    // (a one-shot verb never blocks — FR-013). A host/test that injects its own deps still runs it.
    if (deps === Login.LIVE_DEPS && isCi(this.everOneDeps.env ?? process.env)) {
      return this.ok({
        phase: "login",
        host,
        verificationUrl: null,
        status: "pending",
        reason: "ci",
        hint: "CI cannot complete a device login — set EVER_ONE_TOKEN to an Ever One API key instead.",
      });
    }

    // Before anything is minted: a key Ever One issues must be storable (never minted then lost).
    try {
      await store.assertWritable?.();
    } catch (err) {
      return this.fail({ error: credentialsErrorCode(err), host, message: String(err) }, 1);
    }
    const scopes = [...new Set([...DEFAULT_LOGIN_SCOPES, ...(flags.scope ?? [])])];
    let prompt: { verificationUri: string; userCode: string } | null = null;
    let result: DeviceLoginResult;
    try {
      result = await runDeviceLogin({
        host,
        scopes,
        ...deps,
        onPrompt: (g) => {
          prompt = { verificationUri: g.verification_uri, userCode: g.user_code };
          // Shown NOW (stderr), while the flow polls — the JSON result only lands after approval.
          this.promptSink(
            `To sign in, open ${g.verification_uri_complete ?? g.verification_uri} and confirm the code ${g.user_code}.`,
          );
        },
      });
    } catch (err) {
      return this.fail({ error: "login-failed", host, message: String(err) }, 1);
    }

    // Best-effort: ask Ever One who the key belongs to (its workspace + user) for the record. A
    // failure here never fails the login — the key is valid; `0 whoami` can ask again.
    let who: WhoAmI | undefined;
    try {
      who = await createEverOneClient({
        baseUrl: host,
        token: result.accessToken,
        ...(this.everOneDeps.fetchImpl !== undefined
          ? { fetchImpl: this.everOneDeps.fetchImpl }
          : deps.fetchImpl !== undefined
            ? { fetchImpl: deps.fetchImpl as never }
            : {}),
      }).whoami();
    } catch {
      who = undefined;
    }

    const grantedScopes = result.scopes !== undefined && result.scopes.length > 0 ? result.scopes : scopes;
    const expiresAt =
      result.expiresIn !== undefined
        ? new Date(Date.now() + result.expiresIn * 1000).toISOString()
        : (who?.credential.expires_at ?? undefined);
    const login: StoredLogin = {
      token: result.accessToken,
      tokenType: result.tokenType,
      scopes: grantedScopes,
      ...(expiresAt !== undefined && expiresAt !== null ? { expiresAt } : {}),
      ...(who !== undefined
        ? {
            workspace: { id: who.workspace.id, slug: who.workspace.slug, name: who.workspace.name },
            user: {
              id: who.user.id,
              ...(who.user.handle !== undefined ? { handle: who.user.handle } : {}),
              ...(who.user.displayName !== undefined ? { displayName: who.user.displayName } : {}),
            },
          }
        : {}),
      savedAt: new Date().toISOString(),
    };
    try {
      await store.set(host, login);
    } catch (err) {
      return this.fail({ error: "login-store-failed", host, message: String(err) }, 1);
    }

    const shown = prompt as { verificationUri: string; userCode: string } | null;
    return this.ok({
      phase: "login",
      host,
      verificationUrl: shown ? shown.verificationUri : result.verificationUri,
      userCode: shown ? shown.userCode : null,
      tokenRef: tokenRefFor(host), // by-NAME reference (Principle 9) — never the literal token.
      tokenType: result.tokenType,
      scopes: grantedScopes,
      ...(login.expiresAt !== undefined ? { expiresAt: login.expiresAt } : {}),
      workspace: login.workspace ?? null,
      user: login.user ?? null,
      stored: true,
      authenticated: result.accessToken.length > 0,
      status: "authenticated",
    });
  }

  /**
   * The device-login flow dependencies (fetch/sleep/insecure). The shipped default is the LIVE flow
   * (`{}` — the global `fetch` + a real timer) against the resolved Ever One host; a test injects a
   * loopback-bound fetch. `null` switches the flow off (the verb reports `pending`).
   */
  protected loginDeps: Omit<DeviceLoginOptions, "host" | "onPrompt" | "scopes"> | null = Login.LIVE_DEPS;


  /** The credential store / env / fetch the stored login + whoami use (tests inject fakes). */
  protected everOneDeps: EverOneDeps = {};

  /** Where the verification URL + code are shown while the flow polls (default stderr). */
  protected promptSink: (line: string) => void = (line) => {
    process.stderr.write(line + "\n");
  };
}

/** Is this a CI run? (`CI` set to anything but empty / `0` / `false`.) */
function isCi(env: Readonly<Record<string, string | undefined>>): boolean {
  const v = env["CI"]?.trim().toLowerCase();
  return v !== undefined && v !== "" && v !== "0" && v !== "false";
}
