/**
 * `0 ui` — open the optional dashboard (FR-025; §71.5).
 *
 * IMPORTANT (FR-025): the REAL `0 ui` verb is contributed at runtime by the optional
 * `ever-plugin-ui` (installed via `0 add ui`) — it is NOT a built-in. This core command exists so the
 * binary can give a precise "install it first" answer when the plugin is absent; when the plugin IS
 * installed, it RESOLVES + INVOKES the kernel-contributed `ui` verb (the dashboard is a runtime
 * plugin, §71.5 line 5032) and returns its real result.
 *
 * PRECEDENCE (P3 — the contributed-verb path now lands; the former M2-deferred dispatch is realized):
 *   1. NOT installed (no `ever-plugin-ui` / `…/ui` in ever.yml `plugins:`) ⇒ the not-installed gate:
 *      exit 2 + the typed `ui-plugin-not-installed` error and a `0 add ui` hint. Byte-identical to
 *      before — this command never opens anything when the plugin is absent.
 *   2. Installed AND the kernel-resolved command surface carries a contributed `ui` verb ⇒ DISPATCH
 *      to it (pass through args/flags + cwd) and return its real result. The verb is resolved through
 *      the existing contributed-verb seam — the `CommandPoint` accumulator on `ctx.resolved.registry`
 *      (the same kernel register-phase accumulation `0 add` wires; §70.4, §32) — NOT a hard import of
 *      `@ever-zero/plugin-ui` (it is an optional installed plugin). `ever-plugin-ui.register()` adds exactly
 *      this `ui` `CommandContribution`; the core CLI contributes no kernel `ui` marker of its own
 *      (apps/cli has no `ever` manifest), so the contributed verb is unambiguous.
 *   3. Installed but NO contributed `ui` verb resolved (e.g. the package is wired in ever.yml but not
 *      yet discoverable on disk, or boot degraded the plugin) ⇒ fall back to the historical dispatch
 *      shape `{ phase: "ui", opened: true }` so the installed path stays byte-identical when there is
 *      nothing to dispatch to. Strictly additive — the real verb, when present, takes precedence.
 *
 * Creds-free + offline: the not-installed gate is a pure function of ever.yml (`requiresBoot = false`,
 * so the common path boots no kernel). The kernel is booted LAZILY only when the plugin IS installed
 * AND a resolved surface was not already injected — so the contributed verb can be resolved without
 * making the absent-plugin answer pay for a boot.
 */

import { CommandPoint, DashboardRenderEngineRef, LogsProviderRef, UiSurfacePoint } from "@ever-zero/plugin";
import type { CommandContribution, UiSurfaceContribution } from "@ever-zero/plugin";
import type {
  ExtensionPoint as KernelExtensionPoint,
  ProviderRef as KernelProviderRef,
  ResolvedRuntime,
} from "@ever-zero/kernel";
import * as readline from "node:readline";
import { EverCommand } from "../base-command.js";
import { makeContext, type CommandContext } from "../kernel-bridge.js";
import { DomainsProviderKernelRef } from "../ops/deploy-ops.js";
import type { VerbResult } from "../contracts.js";
import { pluginsListOf, readEverYml } from "../ever-yml.js";
import { PluginAdminProviderRef } from "@ever-zero/plugin-admin";
import { installPluginPackage } from "../install-plugin.js";

/**
 * Does an `ever.yml` `plugins:` entry refer to the dashboard plugin? MUST recognize the SAME name
 * `0 add ui` writes — `resolvePluginPackage("ui")` → the catalog-canonical `@ever-zero/plugin-ui`. The
 * earlier predicate only matched the legacy unscoped `ever-plugin-ui` or a `…/ui` suffix, so a repo
 * wired by `0 add ui` (which writes the SCOPED `@ever-zero/plugin-ui`, ending in `-ui`, NOT `/ui`) was
 * misreported as "not installed" and `0 ui` refused to open even right after a successful `0 add ui`.
 * Accept all the forms a user/tool may write: the short alias, the scoped + legacy package names, and
 * any scope's `…/plugin-ui` or `…/ui` suffix.
 */
function isUiPlugin(entry: string): boolean {
  const s = entry.trim();
  return (
    s === "ui" ||
    s === "@ever-zero/plugin-ui" ||
    s === "ever-plugin-ui" ||
    s.endsWith("/plugin-ui") ||
    s.endsWith("/ui")
  );
}

/** What to do when `0 ui` is run but the dashboard plugin is not installed yet. */
export type UiInstallDecision = "install" | "decline" | "blocked";

/**
 * Decide whether `0 ui` should install the dashboard plugin, without ever blocking automation. Pure +
 * fully testable (no TTY / no readline): `--yes`/`-y` installs; `--no-install` blocks; otherwise PROMPT
 * only when interactive (a real TTY) — a piped/CI/agent run (`isInteractive=false`) is `blocked`, which
 * keeps the deterministic machine contract (FR-002): agents never hit a hidden prompt and can opt in
 * with `--yes`. `confirm()` is the y/n reader (the caller wires a real readline prompt).
 */
export async function decideUiInstall(opts: {
  readonly argv: readonly string[];
  readonly isInteractive: boolean;
  readonly confirm: () => Promise<boolean>;
}): Promise<UiInstallDecision> {
  if (opts.argv.includes("--yes") || opts.argv.includes("-y")) return "install";
  if (opts.argv.includes("--no-install")) return "blocked";
  if (opts.isInteractive) return (await opts.confirm()) ? "install" : "decline";
  return "blocked";
}

/**
 * A single y/n prompt on STDERR (stdout stays the machine-readable JSON channel), defaulting to YES on
 * a bare Enter. Only ever called on a real TTY (see {@link decideUiInstall}); resolves false if stdin
 * closes. Kept tiny + dependency-free (node:readline) per the CLI's no-extra-deps posture.
 */
async function promptYesNo(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await new Promise<string>((resolve) => {
      rl.question(`${question} [Y/n] `, resolve);
    });
    const a = answer.trim().toLowerCase();
    return a === "" || a === "y" || a === "yes";
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

/** The args a contributed `ui` verb receives (mirrors `@ever-zero/plugin-ui`'s `UiCommandArgs`, FR-001). */
interface UiVerbArgs {
  /** Implicit cwd (`0 ui`, `0 ui .`) or explicit workspace path (`0 ui ./workspace`). */
  path?: string;
  /** Single-project mode: a `host:owner/repo` (or bare `owner/repo`) data-repo spec (`--project`). */
  project?: string;
  /** Preferred port (`--port <n>`). */
  port?: number;
  /** Skip launching a browser, print the URL only (`--no-open`). */
  noOpen?: boolean;
}

/** The invocation context the kernel-contributed `ui` verb's `run(...)` reads (its first argument). */
interface UiVerbInvocation {
  readonly args: UiVerbArgs;
  readonly cwd: string;
  /**
   * The kernel-accumulated `UiSurfacePoint` page contributions (048 FR-003/FR-004): dashboard pages
   * OTHER plugins contributed via `reg.get(UiSurfacePoint).add(...)`. Threaded through so `0 ui`
   * actually folds them into `serve({ surfaceContributions })` — the page ROUTES and is SEEN
   * (048 FR-033/Acceptance 2 & 11), not merely accumulated. Omitted when no plugin contributed one
   * (the invocation stays byte-identical to before — FR-009).
   */
  readonly surfaceContributions?: readonly UiSurfaceContribution[];
  /**
   * Boot-resolved provider bindings for the dashboard's `PageDataResolver` seam (048 FR-032;
   * 052 FR-020) — `ref.id → provider instance`, so a contributed page's `ctx.resolve(ref)` reaches
   * the SAME provider the kernel bound at boot (e.g. `ever.domains` — the creds-free default
   * `DomainsProvider`, 052 FR-018) instead of always degrading to the unbound empty state. Omitted
   * when nothing resolved (the invocation stays byte-identical to before — additive).
   */
  readonly providerBindings?: Readonly<Record<string, unknown>>;
  /**
   * The boot-resolved DASHBOARD render engine (019 FR-017/FR-018): the provider a host/plugin bound
   * behind `DashboardRenderEngineRef` (`ever.dashboard-render`) — the swappable DashboardNode
   * projector that lowers `@ever-zero/plugin-ui`'s catalog for `0 ui`, DISTINCT from kit-html's
   * `RenderEngineRef` (`ever.render`). Threaded down so it becomes the serve `renderEngine` UNLESS a
   * host explicitly supplied one. Omitted when NO plugin provides it — the ui-command then falls back
   * to the native `createDashboardEngine` (the invocation stays byte-identical to before — additive).
   */
  readonly dashboardRenderEngine?: unknown;
  /**
   * The HOSTED mode (Ever One parity R73/R101) when Ever One runs this `0 ui` (`EVER_UI_TOKEN` set):
   * its fixed token + the narrowing `AuthorizationPort` from @ever-zero/deploy-ever (+ its `PORT`).
   * Omitted otherwise (the local dashboard — byte-identical invocation).
   */
  readonly hosted?: unknown;
}

export default class Ui extends EverCommand {
  static override summary =
    "Open the optional dashboard plugin (only when ever-plugin-ui is installed).";
  static override description =
    "Opens the optional dashboard. The REAL `0 ui` is contributed at runtime by ever-plugin-ui " +
    "(install via `0 add ui`); this core command gives a precise 'install it first' answer when the " +
    "plugin is absent, and resolves + invokes the contributed verb when it is present (FR-025, §71.5).";
  static override examples = ["0 ui"];
  // Accept the trailing `[path]` positional + the dashboard `--port`/`--no-open` flags so they pass
  // through to the contributed verb; the not-installed gate ignores them.
  static override strict = false;

  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    // Ever One parity R73/R101: when Ever One runs this `0 ui`, serve its token-gated, header-scoped
    // hosted mode (a malformed token fails LOUD — never an ungated dashboard). Read FIRST, and the token
    // dropped from the environment at once, so nothing started later (the lazy boot, an install, a
    // console PTY, an agent) can inherit it.
    let hosted: unknown;
    try {
      hosted = await resolveEverOneUiHosting(this.uiEnv);
    } catch (err) {
      return this.fail({ error: "ui-hosting-misconfigured", message: String(err) }, 2);
    }
    if (hosted !== undefined && this.uiEnv === process.env) delete process.env["EVER_UI_TOKEN"];

    const doc = await readEverYml(ctx.cwd);
    let installed = pluginsListOf(doc).some(isUiPlugin);
    let justInstalled = false;
    if (!installed) {
      // The CLI ships WITHOUT the dashboard by default. Rather than send the user off to a separate
      // `0 add ui`, OFFER to install it right here: prompt on a real terminal, auto-install
      // with `--yes`, and stay deterministic (a typed `ui-plugin-not-installed`, exit 2) for automation.
      const decision = await decideUiInstall({
        argv: this.argv,
        isInteractive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
        confirm: () =>
          promptYesNo("The dashboard (UI) plugin isn't installed. Install it now?"),
      });
      if (decision === "blocked") {
        return this.fail(
          {
            error: "ui-plugin-not-installed",
            hint: "the dashboard is an optional runtime plugin — run `0 add ui` (or `0 ui --yes` to install + open) first (FR-025).",
          },
          2,
        );
      }
      if (decision === "decline") {
        return this.ok({
          phase: "ui",
          installed: false,
          declined: true,
          hint: "No problem — you can install the dashboard later with `0 add ui`.",
        });
      }
      // decision === "install": wire ever.yml + install the package (the same path as `0 add ui`).
      const outcome = await installPluginPackage(ctx.cwd, "ui");
      if (!outcome.ok) {
        return this.fail(
          {
            error: "install-failed",
            phase: "ui",
            package: outcome.package,
            plugins: outcome.plugins,
            install: outcome.install,
            ...(outcome.install.stderr !== undefined ? { stderr: outcome.install.stderr } : {}),
            hint: `the package manager exited non-zero installing ${outcome.package}; check the registry/network, then re-run \`0 ui\` (or \`0 remove ui\` to drop the ever.yml entry).`,
          },
          1,
        );
      }
      installed = true;
      justInstalled = true;
    }

    // Installed: resolve the contributed `ui` verb through the kernel's CommandPoint accumulator and
    // dispatch to it. `ctx.resolved` is used when a surface was already booted (or injected by a test);
    // otherwise we boot LAZILY here — this command keeps `requiresBoot = false` so the absent-plugin
    // answer never pays for a boot, and only the installed path resolves the contributed verb.
    const resolved = ctx.resolved ?? (await this.bootResolved(ctx));
    const verb = this.resolveContributedUiVerb(resolved);
    if (verb?.run) {
      const invocation = this.uiInvocation(ctx, resolved);
      let result: unknown;
      if (hosted !== undefined) {
        // Hosted: a bind failure (a busy PORT — it is never walked) is a typed result, not a crash, so
        // the platform's job log gets the one-shot machine output like every other hosted failure.
        try {
          result = await verb.run({ ...invocation, hosted });
        } catch (err) {
          const code = (err as { code?: unknown } | null)?.code;
          return this.fail(
            {
              error: "ui-hosted-serve-failed",
              ...(typeof code === "string" ? { code } : {}),
              hint: code === "EADDRINUSE" ? "the platform's PORT is already in use" : "the dashboard could not start in hosted mode",
            },
            2,
          );
        }
      } else {
        result = await verb.run(invocation);
      }
      // Never print the dashboard URL in hosted mode — it carries the platform's token (R73).
      if (hosted !== undefined) {
        const r = result as { dashboard?: { port?: number; stop?: () => Promise<void> }; authenticated?: boolean; hosted?: boolean } | undefined;
        if (r?.hosted !== true) {
          // An older dashboard plugin ignored the hosted mode — it must not serve as if it had.
          await r?.dashboard?.stop?.();
          return this.fail(
            { error: "ui-hosted-unsupported", hint: "the installed dashboard plugin does not support the hosted mode — update @ever-zero/plugin-ui" },
            2,
          );
        }
        return this.ok({ phase: "ui", hosted: true, port: r.dashboard?.port ?? null, authenticated: r.authenticated ?? false });
      }
      return this.ok(result);
    }

    // Hosted, but no dashboard verb to serve it: say so — never report the dashboard as opened.
    if (hosted !== undefined) {
      return this.fail(
        {
          error: "ui-hosted-unsupported",
          hint: justInstalled
            ? "installed the dashboard (@ever-zero/plugin-ui), but it is not loadable in this process — run `0 ui` again"
            : "no dashboard plugin resolved to serve the hosted mode — install @ever-zero/plugin-ui in the project",
        },
        2,
      );
    }

    // Just installed but the freshly-added package isn't resolvable in THIS process yet (module
    // resolution / a global `0` that installed into the project's node_modules). Be HONEST: report the
    // install + tell the user to re-run `0 ui` to open it (the next invocation resolves it).
    if (justInstalled) {
      return this.ok({
        phase: "ui",
        installed: true,
        opened: false,
        hint: "Installed the dashboard (@ever-zero/plugin-ui). Run `0 ui` again to open it.",
      });
    }

    // Installed but nothing to dispatch to (package wired but not discoverable, or the plugin degraded
    // at boot): preserve the historical dispatch shape so the installed path stays byte-identical.
    return this.ok({ phase: "ui", opened: true });
  }

  /**
   * Resolve the contributed `0 ui` verb from the kernel-resolved command surface, or `undefined` when
   * none is contributed. Mirrors the established contributed-token seam (`ops/shadow-runtime`,
   * `kernel-bridge.resolveAgent`): read the `CommandPoint` accumulator off `ctx.resolved.registry` and
   * pick the `ui`-named contribution. The caller (`oneShot`) supplies the resolved surface — a booted
   * surface on the context is reused as-is (tests inject one there); when boot was skipped (the common
   * path) `oneShot` obtains one LAZILY via `bootResolved`/`makeContext` — so the dashboard verb can be
   * reached without a hard import of `@ever-zero/plugin-ui`.
   */
  private resolveContributedUiVerb(
    resolved: ResolvedRuntime | null,
  ): CommandContribution | undefined {
    if (!resolved || typeof resolved.registry?.contributions !== "function") return undefined;
    // The `@ever-zero/plugin` CommandPoint is an ExtensionPoint; the kernel registry accumulates against its
    // own structurally-equivalent point brand (same nominal id `ever.command`) — annotate it as the
    // kernel's point so `contributions<CommandContribution>` infers the concrete item type (the same
    // bridge `ops/shadow-runtime` performs for the ShadowRuntime ref).
    const point = CommandPoint as unknown as KernelExtensionPoint<CommandContribution>;
    const contributions = resolved.registry.contributions(point);
    return contributions.find((c) => c.name === "ui" && typeof c.run === "function");
  }

  /**
   * Boot the kernel LAZILY for the installed path (this command's `requiresBoot` is false, so the base
   * skipped boot). Returns the resolved runtime, or `null` when boot did not yield one (outside an Ever Zero
   * repo / a contained boot failure) — in which case the caller degrades to the historical shape.
   */
  private async bootResolved(ctx: CommandContext): Promise<ResolvedRuntime | null> {
    const booted = await makeContext({ cwd: ctx.cwd, mode: "dev" });
    return booted.resolved;
  }

  /**
   * Build the invocation the contributed `ui` verb reads: the passthrough args/flags + the cwd + the
   * kernel-accumulated `UiSurfacePoint` page contributions (048 FR-003/FR-004) so a page another
   * plugin contributed actually reaches `serve({ surfaceContributions })` — routable AND navigable
   * on `0 ui` (048 FR-033). With zero contributors the field is omitted (byte-identical invocation).
   */
  private uiInvocation(ctx: CommandContext, resolved: ResolvedRuntime | null): UiVerbInvocation {
    const surfaceContributions = this.uiSurfaceContributions(resolved);
    const providerBindings = this.uiProviderBindings(resolved);
    const dashboardRenderEngine = this.uiDashboardRenderEngine(resolved);
    return {
      args: parseUiArgs(this.argv),
      cwd: ctx.cwd,
      ...(surfaceContributions.length > 0 ? { surfaceContributions } : {}),
      ...(providerBindings ? { providerBindings } : {}),
      ...(dashboardRenderEngine !== undefined ? { dashboardRenderEngine } : {}),
    };
  }

  /**
   * Resolve the boot-bound DASHBOARD render engine (019 FR-017/FR-018) — the provider a host/plugin
   * bound behind `DashboardRenderEngineRef` (`ever.dashboard-render`) — and thread it into the
   * contributed verb so it becomes the served `renderEngine` (the ui-command's precedence then keeps
   * a host-EXPLICIT engine ahead of it, and falls back to the native `createDashboardEngine` when
   * nothing is bound). Mirrors the optional-resolve pattern above (Domains/Logs/PluginAdmin): a
   * guarded `resolved.registry.resolve(...)` that fail-softs to `undefined` on an unbound/throwing
   * ref, so `0 ui` NEVER hard-fails when no dashboard engine is provided (the native default renders).
   * Kept DISTINCT from kit-html's `RenderEngineRef` — the dashboard catalog is not the app catalog.
   */
  private uiDashboardRenderEngine(resolved: ResolvedRuntime | null): unknown {
    if (!resolved || typeof resolved.registry?.resolve !== "function") return undefined;
    try {
      const engine = resolved.registry.resolve(
        DashboardRenderEngineRef as unknown as KernelProviderRef<unknown>,
      );
      return engine ?? undefined;
    } catch {
      /* unbound ref ⇒ no engine ⇒ ui-command falls back to the native createDashboardEngine (FR-017) */
      return undefined;
    }
  }

  /**
   * Thread the boot-resolved page-provider bindings into the contributed verb (048 FR-032; 052
   * FR-020/FR-018): the SAME `ever.domains` provider the kernel bound (e.g. `@ever-zero/plugin-ui`'s
   * creds-free default) reaches the Domains page's `ctx.resolve(DomainsProviderRef)`, so `0 ui`
   * renders the REAL tracked pool — not a permanently-unbound empty state. Fail-soft: an
   * unresolved ref simply omits the binding (the page's honest empty state — 048 FR-032).
   */
  private uiProviderBindings(
    resolved: ResolvedRuntime | null,
  ): Readonly<Record<string, unknown>> | undefined {
    if (!resolved) return undefined;
    const bindings: Record<string, unknown> = {};
    if (typeof resolved.registry?.resolve === "function") {
      try {
        const domains = resolved.registry.resolve(DomainsProviderKernelRef);
        if (domains) bindings[DomainsProviderKernelRef.id] = domains;
      } catch {
        /* unbound ref ⇒ no binding ⇒ the page degrades honestly (FR-020) */
      }
    }
    // 051 FR-020: bind the boot-resolved SECRETS winner (`ResolvedRuntime.secrets` — plugin >
    // opts > env, FR-002) under its token id (`ever.secrets`) so the "Ever Zero Secrets" page's
    // `ctx.resolve(SecretsProviderRef)` reaches the SAME backend the kernel bound. A `list`-capable
    // winner renders REAL masked SecretMeta[]; the env default (no `list`) honestly reaches the
    // page's `table.emptyText` empty state (FR-020/FR-021) — the binding itself is value-free.
    const secrets = resolved.secrets?.provider;
    if (secrets) bindings["ever.secrets"] = secrets;
    // 050 FR-026/FR-027: bind the boot-resolved LOGS winner (`LogsProviderRef` — `ever.logs`) so
    // the "Logs" page's `ctx.resolve(LogsProviderRef)` reaches the SAME provider the kernel bound
    // at boot (e.g. the `@ever-zero/plugin-logs` default-on store). A `query`-capable winner renders the
    // REAL log table zero-config; an unbound ref simply omits the binding — the page degrades to the
    // honest `LOGS_NOT_CONFIGURED_TEXT` empty state (FR-026). Mirrors the plugin-admin block.
    if (typeof resolved.registry?.resolve === "function") {
      try {
        const logs = resolved.registry.resolve(
          LogsProviderRef as unknown as KernelProviderRef<unknown>,
        );
        if (logs) bindings[LogsProviderRef.id] = logs;
      } catch {
        /* unbound ref ⇒ no binding ⇒ the page degrades honestly (050 FR-026/FR-027) */
      }
    }
    // 054 FR-015: bind the boot-resolved ACTIVE SANDBOX winner (`ResolvedRuntime.sandbox` — plugin
    // winner > opts > the LOCKED OSS node:vm floor, FR-002) under its token id (`ever.sandbox`) so
    // the "Sandbox" page's `ctx.resolve(SandboxProviderRef)` reaches the SAME provider the kernel
    // bound and renders the REAL active backend (node:vm by default); an unbound ref simply omits
    // the binding — the page degrades to the honest `table.emptyText` first-run state (FR-016).
    const sandbox = (resolved as { sandbox?: { provider?: unknown } }).sandbox?.provider;
    if (sandbox) bindings["ever.sandbox"] = sandbox;
    // 053 FR-028/FR-029: bind the boot-resolved PLUGIN-ADMIN winner (`ever.plugin-admin` — the
    // creds-free local default `@ever-zero/plugin-ui` provides) so the `/plugins` page's
    // `ctx.resolve(PluginAdminProviderRef)` reaches the SAME provider the kernel bound and renders
    // the REAL census; an unbound ref simply omits the binding — the page degrades to the honest
    // `table.emptyText` first-run state (FR-026), never a "not provisioned" error.
    if (typeof resolved.registry?.resolve === "function") {
      try {
        const admin = resolved.registry.resolve(
          PluginAdminProviderRef as unknown as KernelProviderRef<unknown>,
        );
        if (admin) bindings[PluginAdminProviderRef.id] = admin;
      } catch {
        /* unbound ref ⇒ no binding ⇒ the page degrades honestly (053 FR-026/FR-029) */
      }
    }
    return Object.keys(bindings).length > 0 ? bindings : undefined;
  }

  /**
   * Read the accumulated `ever.ui-surface` items off the resolved registry (the same structural
   * point-bridge as `resolveContributedUiVerb` uses for `CommandPoint` — 048 FR-003). Malformed
   * items are dropped (the fold downstream must only see `{ plugin, pages[] }` shapes); a missing
   * registry or a throwing accumulator yields `[]` — the built-ins-only surface (048 FR-009).
   */
  private uiSurfaceContributions(
    resolved: ResolvedRuntime | null,
  ): readonly UiSurfaceContribution[] {
    if (!resolved || typeof resolved.registry?.contributions !== "function") return [];
    const point = UiSurfacePoint as unknown as KernelExtensionPoint<UiSurfaceContribution>;
    try {
      const items = resolved.registry.contributions(point);
      return items.filter(
        (c) => c != null && typeof c.plugin === "string" && Array.isArray(c.pages),
      );
    } catch {
      return [];
    }
  }

  /** The environment the hosted-mode check reads (tests inject one). */
  protected uiEnv: Readonly<Record<string, string | undefined>> = process.env;
}

/**
 * Project the residual argv into the contributed `ui` verb's args (`[path]` + `--port`/`--no-open`),
 * so `0 ui ./workspace --port 8080 --no-open` passes through. Read directly off `this.argv` (not
 * `this.parse`) so the verb's `oneShot` stays drivable without oclif plumbing (the unit-test seam).
 * An unknown token is ignored — the gate already decided the plugin is installed; this only forwards.
 */
export function parseUiArgs(argv: readonly string[]): UiVerbArgs {
  const out: UiVerbArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--no-open") {
      out.noOpen = true;
    } else if (tok === "--port") {
      const n = Number(argv[i + 1]);
      if (Number.isFinite(n)) out.port = n;
      i++;
    } else if (tok.startsWith("--port=")) {
      const n = Number(tok.slice("--port=".length));
      if (Number.isFinite(n)) out.port = n;
    } else if (tok === "--project") {
      const spec = argv[i + 1];
      if (spec !== undefined && !spec.startsWith("-")) out.project = spec;
      i++;
    } else if (tok.startsWith("--project=")) {
      out.project = tok.slice("--project=".length);
    } else if (!tok.startsWith("-") && out.path === undefined) {
      out.path = tok; // the first bare positional is the workspace path.
    }
  }
  return out;
}

/**
 * The Ever One hosted mode for `0 ui` (R73/R101): `undefined` unless `EVER_UI_TOKEN` is set, else the
 * token + narrowing port from the bundled @ever-zero/deploy-ever (DYNAMIC import — no static edge to a
 * concrete target). Throws when the token is too weak. Exported for tests.
 */
export async function resolveEverOneUiHosting(env: Readonly<Record<string, string | undefined>>): Promise<unknown> {
  if ((env["EVER_UI_TOKEN"] ?? "").trim().length === 0) return undefined;
  const mod = (await import("@ever-zero/deploy-ever")) as unknown as {
    everOneUiHosting(e: Readonly<Record<string, string | undefined>>): unknown;
  };
  return mod.everOneUiHosting(env);
}
