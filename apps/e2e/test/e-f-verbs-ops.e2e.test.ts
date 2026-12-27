/**
 * E-F-VERBS-OPS · per-verb CLI smoke for the OPS + GATED verbs (spec 034), driven by
 * SPAWNING the real shipped `0` binary (the EXACT `dist/bin/run.js` entry, via the repo's tsx loader).
 *
 * These verbs front real infrastructure (deploy targets, the hosted project, an auth host). Creds-free
 * — no deploy provider bound, no login token, no UI plugin installed — each MUST exit HONESTLY:
 *   - it is a RECOGNIZED command (no oclif "command not found");
 *   - it emits a TYPED not-provisioned / needs-auth / usage result with a CLEAN exit (a non-zero status
 *     where the capability is unavailable, exit 0 where the local-only effect genuinely succeeds);
 *   - it NEVER silently "succeeds" pretending it deployed, and NEVER leaks an unhandled stack trace.
 *
 * CREDS-FREE BY DESIGN (shared harness `_spawn-zero.ts`): the child forces the offline floor + strips
 * every gateway/model key, and has NO deploy/login credential. The OSS `node` deploy target is the
 * DEFAULT and resolves creds-free (the node fallback) — so the deploy-family OPS verbs
 * (`promote`/`rollback` status, `alias`, `inspect`, bare `logs`) report their LOCAL re-point/report
 * state OUT-OF-BOX (exit 0, a genuine local-only success), never a fabricated remote deploy. The TYPED
 * not-provisioned path is the NON-node OPT-IN case (vercel/cloudflare/aws with no bound provider) —
 * asserted via `0 deploy --target-type vercel` here + the ops-layer `deploy-target-not-provisioned`
 * suite. NOTHING here hangs: `0 deploy` with the node default serves a live local server and stays
 * alive, so it is exercised through a NON-default target type (`vercel`) or `--help`; the in-memory ops
 * verbs (promote/rollback/alias/inspect/logs) do NOT start a server, so they run one-shot. `login` never
 * opens a browser/prompt in non-TTY: it returns `status: "pending"`.
 *
 * Coverage (this file): deploy · promote · rollback · alias · domains (052 creds-free ls/add/verify
 * flow) · env · link · logs (050 legacy-degrade + filter-flag not-configured) · login · inspect ·
 * pull · ui.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";

import {
  runZero,
  lastJson,
  makeTempRepo,
  initRepo,
  assertRecognized,
  assertNoStackTrace,
  ZERO_BIN,
  SPAWN_BUDGET_MS,
  type RunResult,
} from "./_spawn-zero.js";

describe("E-F-VERBS-OPS · ops + gated verbs (spawned `0` binary, creds-free honesty)", () => {
  let repo: string;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e smoke.`,
      );
    }
    repo = await makeTempRepo("ever-e2e-ops-");
    await initRepo(repo);
  }, 120_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  function assertHonest(res: RunResult, label: string): void {
    assertRecognized(res, label);
    assertNoStackTrace(res, label);
  }

  it(
    "`0 deploy --help` is recognized and renders usage (bare deploy serves a live local node server)",
    async () => {
      // The OSS default `0 deploy` target is `node`, which BINDS A LOCAL SERVER and stays alive — not a
      // one-shot. We assert the RECOGNIZED-command + usage surface here (its real not-provisioned path is
      // asserted below via a non-default target type), so the suite never hangs on a long-lived server.
      const res = await runZero(["deploy", "--help"], repo);
      assertHonest(res, "deploy --help");
      expect(res.code).toBe(0);
      expect(res.stdout).toMatch(/USAGE/);
      expect(res.stdout).toContain("deploy");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 deploy --target-type vercel` exits HONESTLY when no deploy provider is bound (typed, clean)",
    async () => {
      // A NON-default target type has no OSS local fallback, so creds-free it surfaces the TYPED
      // not-provisioned result + a clean non-zero exit — never a silent success, never a hang.
      const res = await runZero(["deploy", "--target-type", "vercel"], repo);
      assertHonest(res, "deploy --target-type vercel");
      expect(res.code).toBe(1);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(false);
      expect(output["error"]).toBe("deploy-failed");
      // The message names the missing DeployTarget (run `0 add <deploy-target>` + `0 link`).
      expect(String(output["message"])).toContain("DeployTarget");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 promote status` reports the re-point status creds-free via the OSS node default (local-only, exit 0)",
    async () => {
      // The OSS `node` target type (the default) resolves creds-free through the node fallback — so the
      // deploy-family OPS verbs report their LOCAL re-point/report state OUT-OF-BOX, not the pre-fix
      // `deploy-target-not-provisioned`. `promote status` is a read-only local re-point status (exit 0).
      // (The typed not-provisioned path is the NON-node opt-in case — asserted via `deploy --target-type
      // vercel` above + the ops-layer `deploy-target-not-provisioned.test.ts`.)
      const res = await runZero(["promote", "status"], repo);
      assertHonest(res, "promote status");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("promote");
      expect(output["action"]).toBe("status");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 rollback status` reports the re-point status creds-free via the OSS node default (local-only, exit 0)",
    async () => {
      const res = await runZero(["rollback", "status"], repo);
      assertHonest(res, "rollback status");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("rollback");
      expect(output["action"]).toBe("status");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 alias <dep> <domain>` re-points the local alias creds-free via the OSS node default (exit 0)",
    async () => {
      // `0 alias` re-points a LOCAL alias through the node fallback (in-memory bookkeeping, no server, no
      // credential) — an honest local-only success out-of-box.
      const res = await runZero(["alias", "rnd_abc123", "example.com"], repo);
      assertHonest(res, "alias");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("alias");
      expect(output["domain"]).toBe("example.com");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "052 creds-free: `0 domains ls` exits 0 with an EMPTY pool (local default provider, no cloud creds)",
    async () => {
      // SHIPPED 052 (FR-018): `DeployOps.resolveDomainsProvider` falls through to the creds-free
      // `createLocalDomainsProvider` (`.ever/domains.json`) when no live provider is EXPLICITLY
      // selected — so `0 domains ls` is a clean exit-0 with an empty pool, NOT the stale spec-034
      // `domains-failed` (which only fires when a live provider is selected-but-missing). Regression
      // guard: the earlier assertion (exit 1) contradicted the shipped creds-free default.
      const ls = await runZero(["domains", "ls", "--json"], repo);
      assertHonest(ls, "domains ls");
      expect(ls.code).toBe(0);
      const lsOut = lastJson(ls.stdout);
      expect(lsOut.ok).toBe(true);
      expect(lsOut.output["action"]).toBe("ls");
      expect(lsOut.output["domains"]).toEqual([]);

      // Usage guard: `add` without a domain is a TYPED `usage` error + a clean exit (never a crash).
      const addNoArg = await runZero(["domains", "add"], repo);
      assertHonest(addNoArg, "domains add");
      expect(addNoArg.code).toBe(2);
      expect(lastJson(addNoArg.stdout).output["error"]).toBe("usage");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "052 creds-free: `0 domains add <domain>` exits 0 with a PENDING status + a real DNS challenge",
    async () => {
      // 052 FR-002/FR-018: adding an existing domain mints a `pending` domain carrying the DNS
      // challenge the user publishes to THEIR OWN DNS — the default `dns-txt` method at the
      // canonical `_ever-challenge.<domain>` record name. Creds-free (no registrar call), never a
      // fabricated `verified` (NFR-002). This is the NEW 052 add-flow the stale suite never covered.
      const add = await runZero(["domains", "add", "careers.acme.com", "--json"], repo);
      assertHonest(add, "domains add careers.acme.com");
      expect(add.code).toBe(0);
      const out = lastJson(add.stdout);
      expect(out.ok).toBe(true);
      expect(out.output["action"]).toBe("add");
      const domains = out.output["domains"] as ReadonlyArray<Record<string, unknown>>;
      expect(Array.isArray(domains)).toBe(true);
      const domain = domains[0]!;
      expect(domain["name"]).toBe("careers.acme.com");
      // Never fabricated: a freshly-added domain is `pending`, awaiting a REAL DNS match (NFR-002).
      expect(domain["status"]).toBe("pending");
      const challenge = domain["challenge"] as Record<string, unknown>;
      expect(challenge["method"]).toBe("dns-txt");
      expect(challenge["recordName"]).toBe("_ever-challenge.careers.acme.com");
      // The persisted pool now carries the added domain (a SECOND `ls` sees it — same local store).
      const ls2 = await runZero(["domains", "ls", "--json"], repo);
      expect(ls2.code).toBe(0);
      const pool = lastJson(ls2.stdout).output["domains"] as ReadonlyArray<Record<string, unknown>>;
      expect(pool.map((d) => d["name"])).toContain("careers.acme.com");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "052 honesty: `0 domains verify <domain>` NEVER fabricates `verified` without a real DNS match",
    async () => {
      // First add so there is a pending domain to verify (the local store persists across processes).
      await runZero(["domains", "add", "verify-me.acme.test", "--json"], repo);
      // `verify` is gated on a REAL DNS lookup for a domain the test does NOT control. Offline/CI the
      // resolver either FAULTS (typed `domains-failed`, exit 1) or returns a clean no-record answer
      // (`failed`/`verifying`, exit 0) — DNS-environment-dependent. The load-bearing INVARIANT (spec
      // 052 honesty, Constitution P5) is that it is NEVER `verified` and NEVER a leaked stack trace.
      const verify = await runZero(["domains", "verify", "verify-me.acme.test", "--json"], repo);
      assertHonest(verify, "domains verify verify-me.acme.test");
      const out = lastJson(verify.stdout);
      if (out.ok) {
        const domains = out.output["domains"] as ReadonlyArray<Record<string, unknown>>;
        expect(domains[0]!["status"]).not.toBe("verified");
      } else {
        // The typed not-verified degradation — a clean exit 1, never a fabricated success.
        expect(out.output["error"]).toBe("domains-failed");
        expect(verify.code).toBe(1);
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 env ls` reconciles env refs LOCALLY (creds-free success); `0 env add` rejects missing args",
    async () => {
      const ls = await runZero(["env", "ls"], repo);
      assertHonest(ls, "env ls");
      expect(ls.code).toBe(0);
      const { ok, output } = lastJson(ls.stdout);
      expect(ok).toBe(true);
      expect(output["action"]).toBe("ls");
      // env vars are surfaced by NAME only (Principle 9) — an object, possibly empty, never values.
      expect(output["env_vars"]).toBeDefined();

      const add = await runZero(["env", "add"], repo);
      assertHonest(add, "env add");
      expect(add.code).toBe(2);
      expect(lastJson(add.stdout).output["error"]).toBe("usage");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 link` reconciles the local binding and reports pending hosted resolution (creds-free)",
    async () => {
      const res = await runZero(["link"], repo);
      assertHonest(res, "link");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("link");
      // No login token creds-free → it honestly reports the hosted resolution is pending (not invented).
      expect(output["pendingHostedResolution"]).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "050: bare `0 logs` (no @ever-zero/plugin-logs installed) drains the legacy path creds-free via the node default",
    async () => {
      // 050 (FR-011/FR-020): `0 logs` is PROVIDER-FIRST — it drains the boot-bound `LogsProvider`
      // (`ever.logs`, the @ever-zero/plugin-logs default-on store) when one is bound. A bare `0 init` repo has
      // NOT installed @ever-zero/plugin-logs, so NO provider is bound and the verb falls back to the legacy
      // `DeployTargetOps.logs()` path — which now resolves the OSS creds-free node default (the node
      // fallback) and drains the local provenance traces OUT-OF-BOX (exit 0), instead of the pre-fix
      // `logs-failed`. Never a --follow hang, never a stack trace. The queryable-provider success path is
      // exercised in-process by the JOINED boot test + the plugin-logs suite; the filter-flag
      // `notConfigured` degradation (no provider) is asserted just below.
      const res = await runZero(["logs"], repo);
      assertHonest(res, "logs");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("logs");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "050 FR-013: `0 logs --level=warn` (a filter flag, no logs provider) is a TYPED not-configured degradation, exit 0",
    async () => {
      // 050 FR-013: a FILTER flag with no queryable `LogsProvider` bound must NOT crash — it returns
      // a clear, typed `notConfigured` result (an empty entry list + a message pointing at
      // @ever-zero/plugin-logs / observability.exporter), a usable exit-0 state rather than an opaque
      // failure. This is the creds-free 050 degradation the spawned binary can prove deterministically.
      const res = await runZero(["logs", "--level=warn", "--json"], repo);
      assertHonest(res, "logs --level=warn");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["notConfigured"]).toBe(true);
      expect(output["entries"]).toEqual([]);
      expect(String(output["message"]).toLowerCase()).toContain("logs not configured");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 login` is non-interactive in CI: it reports a PENDING device flow, never opens a browser/prompt",
    async () => {
      const res = await runZero(["login"], repo);
      assertHonest(res, "login");
      // CI (the spawn sets CI=1) cannot complete a device login, so it returns an HONEST `pending`
      // status + exit 0 with the EVER_ONE_TOKEN hint — it does NOT block on a browser, a prompt, or a
      // token poll (one-shot, FR-013), and it makes no request.
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("login");
      expect(output["status"]).toBe("pending");
      expect(output["reason"]).toBe("ci");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 inspect <dep>` returns the local deployment report creds-free via the OSS node default (exit 0)",
    async () => {
      // `0 inspect` reports the local deploy's metadata (routes, tier mix, resolved providers) through the
      // creds-free node fallback out-of-box — not the pre-fix `inspect-failed`.
      const res = await runZero(["inspect", "rnd_abc123"], repo);
      assertHonest(res, "inspect");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("inspect");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 pull` performs the deterministic LOCAL env reconcile creds-free (honest about hosted needs)",
    async () => {
      const res = await runZero(["pull"], repo);
      assertHonest(res, "pull");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("pull");
      // Unifies `0 env pull` (FR); env refs surfaced by NAME, resolved=false creds-free (no secrets read).
      expect(output["env_refs"]).toBeDefined();
      expect(output["resolved"]).toBe(false);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 ui --no-install --no-open` offers the install hint when no UI plugin is present (no crash)",
    async () => {
      // The dashboard is an OPTIONAL runtime plugin. With `--no-install` in non-TTY, the verb refuses to
      // auto-install and emits a TYPED `ui-plugin-not-installed` result pointing at `0 add ui` — it does
      // NOT crash, hang, or spawn a package manager.
      const res = await runZero(["ui", "--no-install", "--no-open"], repo);
      assertHonest(res, "ui --no-install");
      expect(res.code).toBe(2);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(false);
      expect(output["error"]).toBe("ui-plugin-not-installed");
      // The hint offers the install path (FR-025).
      expect(String(output["hint"])).toContain("0 add ui");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "bare `0` in non-TTY exits CLEANLY with a typed no-tty notice (it does NOT hang the console)",
    async () => {
      // Bare `0` opens the Ink agentic console — which needs a TTY. Spawned non-interactively (CI), it
      // MUST detect there's no TTY and exit cleanly with a TYPED notice, never blocking on stdin or
      // wedging the process. The shared `runZero` timeout would surface a hang as a loud failure.
      const res = await runZero([], repo);
      assertRecognized(res, "(bare 0)");
      assertNoStackTrace(res, "(bare 0)");
      expect(res.code).toBe(0);
      // The bare console prints its OWN typed JSON envelope (not the verb-result shape), so parse the
      // last `{...}` line directly.
      const line = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("{") && l.endsWith("}"))
        .at(-1);
      expect(line, `no JSON notice line in bare \`0\` stdout:\n${res.stdout}`).toBeDefined();
      const notice = JSON.parse(line!) as { branch: string; interactive: boolean; reason: string };
      expect(notice.branch).toBe("console");
      expect(notice.interactive).toBe(false);
      expect(notice.reason).toBe("no-tty");
      // The startup self-update OFFER must NEVER fire in a non-interactive / CI run (the harness sets
      // CI=1 + a non-TTY stdin): no update prompt, no global install, no restart line. A network probe
      // here would also risk a hang that the runZero timeout would surface — its absence is part of the
      // determinism guarantee for one-shot/automation use (the update-check unit tests cover the
      // interactive accept/decline paths separately).
      const blob = `${res.stdout}\n${res.stderr}`;
      expect(blob).not.toMatch(/A newer 0 is available|Updating 0 to|Restarting `0` to use the new version/);
    },
    SPAWN_BUDGET_MS,
  );
});
