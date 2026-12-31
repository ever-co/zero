/**
 * kernel-bridge — boot the kernel from ever.yml, resolve providers, and assemble the
 * `CommandContext` the verbs run against (§70.4: loading/grant/wiring is delegated to
 * @ever-zero/kernel, never re-implemented here; §75.3: resolved ONCE at boot).
 *
 * The CLI is the SURFACE; the kernel is the engine. Every teaching/loop/why intent reaches the
 * model through the resolved `AgentProvider` (Principle 8). The runtime drives dev/build/loop.
 */

import { isEverOneTarget } from "./ops/ever-one-session.js";
import type { LogsProvider as EverLogsProvider, DomainsProvider as EverDomainsProvider } from "@ever-zero/core";
import { promises as fsp } from "node:fs";
import * as nodePath from "node:path";
import {
  createKernel,
  type DiscoveredPlugin,
  type ResolvedRuntime,
  type ProviderRef as KernelProviderRef,
  type SecretsProvider,
  type SecretsResolution,
  type FrameworkContribution,
} from "@ever-zero/kernel";
import type { AuditSink } from "@ever-zero/core";
// 055: the creds-free local `process` durable runner (the child-process floor) the bridge injects
// as `KernelOptions.durableProvider`, so durable jobs (console/rebake/task) run locally with zero
// credentials when no `runner:` backend is selected (FR-006, OSS-only-defaults).
import { createProcessDurableProvider } from "@ever-zero/runtime";
import {
  AgentProviderRef,
  LAYOUT_CONCEPTS,
  assembleInstructionPreamble,
  createAgentsDocumentParser,
} from "@ever-zero/core";
import type { AgentsDocument } from "@ever-zero/core";
import type {
  AgentProvider,
  LayoutOverrides,
  Concept,
  InstructionPreamble,
  ProjectLayout,
} from "@ever-zero/core";
import type { CompliancePolicy } from "@ever-zero/core/onramp";
import { resolveRepoContext, type RepoContext } from "./repo-context.js";
import { TeachingJournalStore } from "./journal.js";
import { resolveTeachingGit, type TeachingGitProvider } from "./git-bridge.js";
import { DeployOps, resolveNodeDeployOps, type DeployOpsDeps } from "./ops/deploy-ops.js";
import { DeploymentsProviderRef } from "@ever-zero/plugin";
import type { DeployTargetOps, DeploymentsProvider, ImmutableRender } from "./ops/contracts.js";
import { createLocalDeployStore } from "./ops/deploy-store.js";
import { createDefaultDeploymentsProvider } from "./ops/default-deployments-provider.js";
import { planTarget } from "./ops/plan.js";
import { readEverYml, type EverYml } from "./ever-yml.js";
import { selectionFromEverYml } from "./config/materialize.js";
import { applyManifestBridge } from "./config/manifest-bridge.js";
import {
  recognizeCompat,
  compatInstructionPaths,
  EMPTY_COMPAT_RECOGNITION,
  type CompatRecognition,
} from "./config/compat-recognition-bridge.js";
import { pluginOptionsFromEverYml } from "./config/eve-options.js";
import { genericPluginOptionsFromEverYml } from "./config/plugin-options.js";
import { flueSelectionFromEverYml } from "./config/runtime.js";
import { resolveWithProfile } from "./console/profiles/resolve.js";
import type { Profile } from "./console/contracts-v2.js";
import { makeOfflineAgent, OfflineAgent } from "./offline-agent.js";
import { localAgentForBoot } from "./config/local-agent.js";

/** The sockets a command resolves through the kernel (cli-command.ts §43-52). */
export interface CommandContext {
  cwd: string;
  /** true iff ever.yml + .ever/ are present here (gates non-scaffold verbs). */
  isEverRepo: boolean;
  repo: RepoContext;
  /**
   * the resolved Agent — every teaching/loop/why intent goes through this (Principle 8).
   *
   * It is the creds-free OFFLINE FLOOR ({@link makeOfflineAgent}) when no real, model-backed provider
   * is configured/resolved, so the teaching family works out-of-box CREDS-FREE (gap #1). It is `null`
   * ONLY when boot is skipped / outside an Ever Zero repo (read-only verbs that never touch a model). Use
   * {@link agentOffline} to tell the offline floor apart from a real configured provider.
   */
  agent: AgentProvider | null;
  /**
   * true when {@link agent} is the deterministic OFFLINE FLOOR (no real model configured), false when a
   * real model-backed AgentProvider resolved. Diagnostics (`0 check`/`0 status`) report this so the
   * operator can tell a creds-free/offline run apart from a model-backed one (Principle 8).
   */
  agentOffline: boolean;
  /** the boot result, when the kernel booted (null outside an Ever Zero repo / before boot). */
  resolved: ResolvedRuntime | null;
  /** the ordered teaching journal store (writes through GitProvider in the shipped flow). */
  journal: TeachingJournalStore;
  /**
   * the resolved Git data-plane teaching verbs commit their projected diff through (§38.1; FR-019).
   * The default is the creds-free LOCAL universal floor (`@ever-zero/git-generic` over isomorphic-git);
   * a host-backed GitProvider swaps in declaratively with no code change here.
   */
  git: TeachingGitProvider;
  /** the effective ever.yml config (a `--profile` overlay applied on top when one was selected). */
  config: EverYml;
  /** the resolved `--profile` overlay, when one was applied (FR-021); null otherwise. */
  profile: Profile | null;
  /**
   * the declarative deploy TARGET TYPE selected in ever.yml (the `deploy:` token), resolved ONCE at
   * boot (§75.3). `node` (the OSS default) when the ever.yml `deploy: node` / `deploy.target: node`
   * token (or the `target:`/`link.target` token) names node — or when NO deploy token is set at all
   * (the OSS-only default). A non-node token (`vercel`/…) is carried verbatim so the deploy command
   * only arms the creds-free node fallback for the node type; the opt-in targets resolve through their
   * own bound provider. Read by `0 deploy` to select the node `DeployTargetOps` at boot.
   */
  deployTargetType: string;
  /**
   * OPTIONAL Ever One seam (parity R108/R151): the credential store / env / fetch the hosted verbs
   * use. Absent ⇒ the real ones (the owner-only file store, `process.env`, the global fetch); tests
   * inject fakes so no hosted call ever touches the network or the operator's login.
   */
  everOne?: import("./ops/ever-one-session.js").EverOneDeps & {
    readonly sleep?: (ms: number) => Promise<void>;
    readonly currentBranch?: () => Promise<string | undefined>;
  };
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). Folded ONCE at
   * boot from the data-repo's recognized instruction files (identity/rules/duties/framing + the unified
   * `AGENTS.md` agent sections + the canonical writable sink `.ever/instructions.md`) over the SAME 036
   * `resolvedLayout` view the kernel already produced, using a creds-free `node:fs` read-only `readBody`.
   * The dev/render path threads its `{ text, contentHash }` onto the AgentProvider call so the LIVE
   * Agent prepends the authored standing guidance as the leading `<instructions>` block of its prompt
   * (FR-014). `null` when no instruction file is recognized (the greenfield zero-cost case, FR-010), or
   * when boot was skipped / produced no layout. Creds-free.
   */
  instructionPreamble: InstructionPreamble | null;
  /**
   * The boot-time SEC disclosure PRESENCE findings (047 FR-007): one attributable present/missing result
   * per required disclosure, computed at boot when the OPT-IN SEC framework is selected
   * (`compliance.frameworks: [sec]`) from the operator's declared `compliance_sec.disclosures.present`
   * set. Surfaced by `0 compliance show` so a missing required disclosure is REPORTED at boot, never
   * silently assumed present. Empty `[]` when SEC is not selected / boot was skipped (additive).
   */
  secDisclosures: readonly SecDisclosureFinding[];
  /**
   * The OPT-IN compatibility RECOGNITION folded at boot (045 FR-004): when the operator selects a
   * compatibility plugin in `extensions:` that recognizes an external agent standard, this carries the
   * recognized concept LOCATIONS (instructions/memory/skills/agents…) the host consumed — the recognized
   * instruction sources are folded into {@link instructionPreamble}. `{ recognized:false, concepts:[] }`
   * when no compatibility plugin is selected / nothing was recognized / boot was skipped (additive no-op).
   * The host names no concrete plugin/standard (the integration-naming rule).
   */
  compatRecognition: CompatRecognition;
  /** structured, machine-readable logger so another agent can drive `0` (FR-030). */
  log(line: string): void;
}

export interface BootOptions {
  cwd: string;
  mode?: "dev" | "build" | "deploy";
  /** when true, do NOT boot the kernel (read-only verbs that never touch providers). */
  skipBoot?: boolean;
  /** the `--profile <name>` overlay to apply on top of ever.yml (FR-021), if any. */
  profile?: string;
}

/**
 * Parse the OPTIONAL `ever.yml` `layout:` block into the kernel's `LayoutOverrides` shape (036; T040).
 *
 * The CLI is the HOST: it (not the kernel, FR-012) reads `ever.yml` and hands the parsed `layout:`
 * map into `DeclarativeSelection.layout` — exactly as it parses `providers:`/`extensions:`. The
 * always-on layout resolver consults this map ONCE at boot as the tier-1 `config` precedence input.
 *
 * Strictly ADDITIVE / behavior-neutral for every existing repo:
 *   - no `layout:` key, or a `layout:` that is not a plain object ⇒ `undefined` (pure auto-detect);
 *   - an explicit empty `layout: {}` ⇒ `{}` (a no-op override map, distinct from absent);
 *   - only the closed concept set ({@link LAYOUT_CONCEPTS}) is forwarded — unknown keys are dropped
 *     here (and rejected by {@link EVER_YML_SCHEMA} under `0 validate`).
 *
 * VALUE FORMS pass through verbatim (a bare path, a named convention, a `{from,path}` pair, or an
 * ordered union list); their normalization + precedence is the kernel/core resolver's job, not the
 * host's. The input is never mutated (a reviewable data read, Principle 1). No product names — the
 * conventions are the generic `ever`/`repo-root`/`filesystem`.
 */
export function parseLayoutOverrides(config: EverYml): LayoutOverrides | undefined {
  const raw = (config as { layout?: unknown }).layout;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const concept of LAYOUT_CONCEPTS) {
    if (Object.prototype.hasOwnProperty.call(src, concept) && src[concept] !== undefined) {
      out[concept] = src[concept];
    }
  }
  return out as { [K in Concept]?: unknown } as LayoutOverrides;
}

/**
 * Read the OPTIONAL `ever.yml` `extensions:` opt-in list as a string array (045 T039). The HOST
 * surfaces it on the kernel `DeclarativeSelection` (the kernel gates which contributions register
 * against it) and the manifest bridge consults it to find a selected compatibility plugin. Strictly
 * defensive: a missing/non-array `extensions:` ⇒ `[]` (no opt-in), and non-string entries are dropped.
 * No product names — this is a generic pass-through of the operator's declarative opt-in tokens.
 */
export function extensionsFromConfig(config: EverYml): string[] {
  const raw = (config as { extensions?: unknown }).extensions;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is string => typeof e === "string");
}

/**
 * Alias of {@link parseLayoutOverrides} (036; T040). Reads the same `ever.yml` `layout:` block into
 * the kernel's `LayoutOverrides` shape — the host→kernel hand-off the always-on layout resolver
 * consults once at boot. Provided as an additive, intention-revealing name for the same extraction;
 * the kernel still never opens ever.yml (FR-012).
 */
export const layoutOverridesFromConfig = parseLayoutOverrides;

/**
 * Parse the OPTIONAL `ever.yml` `compliance:` block into the kernel's `CompliancePolicy` shape (039;
 * T046). The CLI is the HOST: it (not the kernel, Principle 1) reads `ever.yml` and hands the parsed
 * `compliance:` block into `DeclarativeSelection.compliance` — exactly as it parses `providers:`/
 * `layout:`. The always-on governance resolver consults it ONCE at boot.
 *
 * Strictly ADDITIVE / behavior-neutral for every existing repo:
 *   - no `compliance:` key, or a `compliance:` that is not a plain object ⇒ `undefined` (the engine
 *     resolves the safe default tier `standard`, FR-002);
 *   - an explicit empty `compliance: {}` ⇒ `{}` (a present-but-empty block ⇒ also the default tier).
 *
 * The block passes through VERBATIM (`risk_tier`, `kill_switch`, `audit`, the opaque `frameworks`); its
 * validation (an invalid `risk_tier` is rejected, FR-016) is the kernel's Selection job, not the host's.
 * The input is never mutated (a reviewable data read, Principle 1). No product/regulator names.
 */
export function parseCompliancePolicy(config: EverYml): CompliancePolicy | undefined {
  const raw = (config as { compliance?: unknown }).compliance;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  // Pass the declarative block through verbatim as the kernel's CompliancePolicy selection surface.
  return raw as CompliancePolicy;
}

/**
 * Read the OPTIONAL `ever.yml` `secrets.provider:` selection (051-secrets-providers, FR-005) — the
 * `secrets:` block's reserved `provider` key naming the secrets BACKEND, exactly the `git: <provider>`
 * precedent: `secrets: { provider: doppler }` selects `@ever-zero/provider-secrets-doppler` as the
 * `SecretsProviderRef` winner. The HOST (the CLI, Principle 1) parses it and threads it onto the
 * kernel selection's `providers.secrets` LAYER (the kernel's generic first/bail pass resolves it;
 * a selected-but-missing backend fails loud with the FR-018 typed selection error).
 *
 * Strictly ADDITIVE / behavior-neutral: no `secrets:` block, a non-object block, or a block without
 * a `provider` key ⇒ `undefined` (no layer; the kernel binds today's env default — FR-001). Every
 * OTHER `secrets:` entry stays the by-name reference map it always was (Principle 9).
 */
export function secretsProviderSelectionFromConfig(config: EverYml): string | undefined {
  const raw = (config as { secrets?: unknown }).secrets;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const provider = (raw as Record<string, unknown>)["provider"];
  return typeof provider === "string" && provider.trim().length > 0 ? provider.trim() : undefined;
}

/**
 * Read the OPTIONAL `ever.yml` top-level `runner:` selection (055-durable-execution-providers,
 * FR-005/FR-010) — the durable-backend token naming which `DurableExecutionProvider` plugin hosts
 * long-lived jobs, exactly the `git: <provider>` / `secrets.provider:` precedent. Threaded onto
 * the kernel selection's `providers.runner` LAYER (the kernel's generic first/bail pass resolves
 * it; a selected-but-missing backend fails loud with the FR-014 typed selection error — NEVER a
 * silent `process` fallback).
 *
 * Strictly ADDITIVE / behavior-neutral: no `runner:` key, a non-string value, or a blank value ⇒
 * `undefined` (no layer; the kernel binds the creds-free local `process` default — FR-006, zero
 * credentials). The optional non-secret options ride the `runners.<id>.*` config block, NOT here.
 */
export function runnerSelectionFromConfig(config: EverYml): string | undefined {
  const raw = (config as { runner?: unknown }).runner;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

/**
 * Read the OPTIONAL `ever.yml` top-level `sandbox:` selection (054-server-sandbox-providers,
 * FR-005/FR-006) — the token naming which `SandboxProvider` backend hosts untrusted execution,
 * exactly the `runner:` / `secrets.provider:` precedent. Threaded onto the kernel selection's
 * `providers.sandbox` LAYER (resolve-sandbox's `selection.selectedFor('sandbox')`); a
 * selected-but-missing backend fails loud with the FR-006 typed `SandboxSelectionError` — NEVER a
 * silent fallback to the locked OSS `node:vm` floor.
 *
 * Accepts BOTH documented shapes (quickstart steps 1/5/6):
 *   - the one-line string form `sandbox: agentos`, and
 *   - the structured block `sandbox: { provider: agentos, config: {...}, tokenName: ... }` (the
 *     reserved `provider` key names the backend; the rest is the plugin's own options block).
 *
 * Strictly ADDITIVE / behavior-neutral: no `sandbox:` key, a non-string/blank string value, or a
 * block without a `provider` key ⇒ `undefined` (no layer; the kernel binds the LOCKED OSS `node:vm`
 * floor — FR-002, OSS-only-defaults). The optional non-secret options ride the block itself, NOT here.
 */
export function sandboxSelectionFromConfig(config: EverYml): string | undefined {
  const raw = (config as { sandbox?: unknown }).sandbox;
  if (typeof raw === "string") {
    return raw.trim().length > 0 ? raw.trim() : undefined;
  }
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const provider = (raw as Record<string, unknown>)["provider"];
    return typeof provider === "string" && provider.trim().length > 0 ? provider.trim() : undefined;
  }
  return undefined;
}

/** The canonical @ever-zero/plugin-logs package name — the key its options ride under (050 FR-014). */
export const LOGS_PLUGIN_NAME = "@ever-zero/plugin-logs";

/**
 * Read the OPTIONAL `ever.yml` `observability.exporter` token (050-logs, FR-014/FR-026) — the
 * declarative selector for the logs sink: `none` opts the default-on local store OUT, `otel:log-store`
 * selects it explicitly, any other token leaves the host's exporter winning. The HOST (the CLI,
 * Principle 1) reads it and threads it onto `pluginOptions['@ever-zero/plugin-logs'].exporterToken` (the
 * generic per-plugin options bridge, 053 FR-009) so `@ever-zero/plugin-logs`'s `createLogsPlugin({
 * exporterToken })` selects the right store at boot instead of always defaulting on.
 *
 * Strictly ADDITIVE / behavior-neutral: no `observability:` block, a non-object block, or a block
 * without a string `exporter` key ⇒ `undefined` (no options threaded; the plugin's FR-026 default-on
 * store wins). The kernel never opens ever.yml — this is the host projection.
 */
export function exporterTokenFromConfig(config: EverYml): string | undefined {
  const raw = (config as { observability?: unknown }).observability;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const exporter = (raw as Record<string, unknown>)["exporter"];
  return typeof exporter === "string" && exporter.trim().length > 0 ? exporter.trim() : undefined;
}

/**
 * Project the `observability.exporter` token onto the `@ever-zero/plugin-logs` per-plugin options block
 * (050 FR-014) — `pluginOptions['@ever-zero/plugin-logs'] = { exporterToken }` — so the logs plugin's
 * `createLogsPlugin({ exporterToken })` opts out on `none` and selects the local store on
 * `otel:log-store`. ABSENT ⇒ `undefined` (no block; the plugin's default-on store wins — additive).
 */
export function logsPluginOptionsFromConfig(
  config: EverYml,
): Record<string, unknown> | undefined {
  const exporterToken = exporterTokenFromConfig(config);
  if (exporterToken === undefined) return undefined;
  return { [LOGS_PLUGIN_NAME]: { exporterToken } };
}

/**
 * The token forms that select the OPT-IN SEC compliance framework (`@ever-zero/compliance-sec`, 047) in the
 * 039 `compliance.frameworks` array: the short framework token `"sec"` (the package's
 * `SecFrameworkToken`) and the package-name token `"@ever-zero/compliance-sec"`. Recognized BY NAME only;
 * the host never imports the SEC package or interprets its rules (NFR-006).
 */
const SEC_FRAMEWORK_TOKENS: readonly string[] = ["sec", "@ever-zero/compliance-sec"];

/**
 * Detect whether the OPT-IN SEC compliance framework (047) is selected in ever.yml — i.e. whether the
 * 039 `compliance.frameworks` array names the SEC framework (short `sec` or `@ever-zero/compliance-sec`).
 *
 * Strictly ADDITIVE / behavior-neutral: no `compliance:` block, a `frameworks` that is absent/non-array,
 * or a `frameworks` that omits the SEC token ⇒ `false` (the deployment runs on the bare 039 posture with
 * zero SEC controls, FR-002; OSS-only defaults). The host only RECOGNIZES the selection — it imports no
 * SEC package and interprets no SEC rule (the kernel resolves the framework once at boot, FR-012/NFR-006).
 */
export function secFrameworkSelected(config: EverYml): boolean {
  const compliance = (config as { compliance?: unknown }).compliance;
  if (compliance === null || typeof compliance !== "object" || Array.isArray(compliance)) return false;
  const frameworks = (compliance as { frameworks?: unknown }).frameworks;
  if (!Array.isArray(frameworks)) return false;
  return frameworks.some((f) => typeof f === "string" && SEC_FRAMEWORK_TOKENS.includes(f));
}

/**
 * Parse the OPTIONAL `ever.yml` `compliance_sec:` block into its kernel selection surface (047; T004).
 * The SEC package keeps its OWN options block SEPARATE from the 039 `compliance:` block so NO SEC type
 * crosses @ever-zero/core's or the 039 engine's seam (NFR-006); the host (the CLI, Principle 1) reads it and
 * threads it through VERBATIM, exactly as {@link parseCompliancePolicy} threads the 039 block. The kernel
 * never opens ever.yml (FR-012); validation of the SEC options is the `@ever-zero/compliance-sec` package's
 * `parseSecConfig` job (against the vendored `compliance-sec.schema.json`), NOT the host's.
 *
 * Strictly ADDITIVE / behavior-neutral for every existing repo:
 *   - no `compliance_sec:` key, or one that is not a plain object ⇒ `undefined` (a no-op pass-through);
 *   - an explicit empty `compliance_sec: {}` ⇒ `{}` (present-but-empty ⇒ the package defaults apply).
 *
 * The input is never mutated (a reviewable data read, Principle 1). The returned block is opaque to the
 * host — it carries the package's declarative `minTier`/`audit`/`disclosures` keys through unchanged.
 */
export function parseSecCompliance(config: EverYml): Record<string, unknown> | undefined {
  const raw = (config as { compliance_sec?: unknown }).compliance_sec;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  // Pass the declarative SEC options block through verbatim (the package validates it, not the host).
  return raw as Record<string, unknown>;
}

/**
 * A GENERIC, host-local mirror of the SEC package's `DisclosureFinding` (047 FR-007) — the boot-time
 * present/missing presence result surfaced through `0 compliance show`. Mirrored STRUCTURALLY so no
 * SEC type crosses the host seam (NFR-006): the host only carries the generic present/missing data,
 * never imports the SEC finding type eagerly (the SEC package is dynamic-import opt-in).
 */
export interface SecDisclosureFinding {
  /** The required disclosure key (e.g. `relationship`, `conflicts`, `privacy-notice`). */
  readonly key: string;
  /** The rule that requires it (a SEC regulation token). */
  readonly rule: string;
  /** present iff the operator declared it (`compliance_sec.disclosures.present`); else missing. */
  readonly status: "present" | "missing";
  /** required ⇒ its absence is a hard finding; advisory ⇒ informational. */
  readonly severity: "required" | "advisory";
}

/** The governance wiring the host projects from an OPT-IN framework selection (047; A1). */
export interface GovernanceFrameworkWiring {
  /** The GENERIC 039 framework contributions to forward into the kernel (no framework type crosses). */
  frameworks: readonly FrameworkContribution[];
  /** The host-wired AuditSink a mandated-audit tier requires (fail-closed, Acceptance #9), if any. */
  auditSink?: AuditSink;
  /**
   * The boot-time disclosure PRESENCE findings (047 FR-007): one attributable present/missing result per
   * required disclosure, from the operator's declared `compliance_sec.disclosures.present` set validated
   * against the SEC required set. Surfaced through `0 compliance show` so a missing required disclosure
   * is REPORTED at boot, never silently assumed present. Empty when SEC is not selected.
   */
  disclosureFindings: readonly SecDisclosureFinding[];
}

/**
 * Project the OPT-IN SEC compliance framework (047) selected in ever.yml into the GENERIC governance
 * wiring the kernel consumes — the fix that makes `compliance.frameworks: [sec]` take REAL runtime
 * effect (FR-001/FR-004/FR-006/FR-007/FR-008/FR-012). When `secFrameworkSelected(config)` is true the
 * HOST (the CLI, Principle 1) loads `@ever-zero/compliance-sec`, validates its own `compliance_sec:` options
 * block (`parseSecConfig` — NOT the host's job to interpret), builds the SEC contribution, and adapts it
 * onto the kernel's generic `{ name, minTier?, tighten? }` placeholder via the package's OWN adapter
 * (`toFrameworkContribution(buildSecContribution(...))`). NO SEC type crosses the seam (NFR-006): the
 * host hands the kernel only the generic shape + a generic `@ever-zero/core` `AuditSink`. The conforming
 * creds-free in-memory 17a-4 sink is wired as the mandated-audit destination so a high-tier SEC boot has
 * a resolvable, 17a-4-conforming sink (the real WORM/archive transport stays an opt-in swappable plugin).
 *
 * The dynamic import keeps the SEC package OPT-IN and zero-cost when unselected (a project that never
 * lists the framework never loads it). A selected-but-uninstalled SEC package fails LOUD with a typed,
 * honest error (never a silent no-op that would drop the requested controls — Principle 5 honesty).
 *
 * Returns `null` when the SEC framework is NOT selected (the additive no-op — bare 039 posture, FR-002).
 */
export async function loadSecGovernanceFrameworks(
  config: EverYml,
): Promise<GovernanceFrameworkWiring | null> {
  if (!secFrameworkSelected(config)) return null;
  let sec: typeof import("@ever-zero/compliance-sec");
  try {
    sec = await import("@ever-zero/compliance-sec");
  } catch (cause) {
    throw new Error(
      "ever.yml selects the SEC compliance framework (compliance.frameworks: [sec]) but " +
        "`@ever-zero/compliance-sec` is not installed — run `0 add @ever-zero/compliance-sec` (the framework is " +
        "opt-in; it is never a default). The requested controls are NOT applied until it is installed.",
      { cause },
    );
  }
  // The package validates its OWN options block (the host never interprets SEC rules, NFR-006).
  const secConfig = sec.parseSecConfig(parseSecCompliance(config));
  // Adapt the SEC contribution onto the kernel's GENERIC placeholder via the package's own adapter.
  const contribution = sec.toFrameworkContribution(sec.buildSecContribution(secConfig));
  // The conforming creds-free in-memory 17a-4 sink — a real, 17a-4-conforming destination so the
  // mandated-audit boot succeeds (the production WORM/archive transport is a swappable opt-in plugin).
  const auditSink: AuditSink = sec.inMemorySec17a4Sink();
  // 047 FR-007: run the boot-time DISCLOSURE PRESENCE validation over the operator's DECLARED-PRESENT
  // set (`compliance_sec.disclosures.present`, threaded through parseSecConfig into config.disclosures)
  // against the SEC required set — one attributable present/missing finding per required disclosure. A
  // missing required disclosure is SURFACED (through `0 compliance show`), never silently assumed present
  // (Acceptance #8). The package owns the validation (the host never interprets SEC rules, NFR-006); the
  // host mirrors the result into its GENERIC finding shape so no SEC type crosses the seam.
  const declared = secConfig.disclosures ?? { present: [] };
  const findings = sec.validateSecDisclosures(declared);
  const disclosureFindings: SecDisclosureFinding[] = findings.map((f) => ({
    key: String(f.key),
    rule: String(f.rule),
    status: f.status,
    severity: f.severity,
  }));
  return { frameworks: [contribution], auditSink, disclosureFindings };
}

/**
 * Resolve the kernel selection surface from ever.yml. The kernel reads providers selected as
 * declarative values; we pass the parsed object through as the selection surface.
 *
 * The `layout:` block (036) is threaded through as `selection.layout` so the always-on layout
 * resolver consults it at boot (the kernel never opens ever.yml itself, FR-012). ABSENT ⇒ omitted
 * ⇒ pure auto-detect (additive — an ever.yml without `layout:` is a no-op here).
 *
 * TODO(M2): map the richer ever.yml selection grammar (per-layer winners) into the kernel's
 * `DeclarativeSelection` shape once feature 001 finalizes it. Today an empty `providers:` selection
 * boots the sole provider of each ref (the kernel's unselected-ref path).
 */

/**
 * Resolve the kernel selection surface from ever.yml and boot. The HOST parses ever.yml (the kernel
 * never opens it — Principle 1) and projects its `runtime:`/`materialize:`/`secrets:` block into the
 * kernel `DeclarativeSelection` via {@link selectionFromEverYml} (T038), so a `runtime:` selection
 * arms the 035 runtime + 037 materialization seams at boot. A native config (no generation-layer keys)
 * yields an EMPTY selection — every ref binds its sole provider exactly as before (strictly additive).
 *
 * A malformed generation-layer block is surfaced loudly (the verb's boot-failure path catches it)
 * rather than silently dropped — a misconfigured `materialize:` should not boot a degraded kernel.
 *
 * The OPTIONAL `ever.yml` `layout:` block (036) is parsed via {@link parseLayoutOverrides} and threaded
 * onto the SAME projected selection as `selection.layout`, so the always-on layout resolver consults it
 * once at boot. ABSENT ⇒ omitted ⇒ pure auto-detect (additive — an ever.yml without `layout:` is a no-op
 * here). The two features compose: 037 projects the generation-layer selection; 036 narrows WHERE each
 * layout concept is recognized on the SAME selection surface.
 */
/** The kernel boot result + the host-computed 047 SEC disclosure findings (surfaced at boot, FR-007). */
interface BootKernelResult {
  resolved: ResolvedRuntime;
  /** The boot-time SEC disclosure present/missing findings (empty when SEC is not selected). */
  disclosureFindings: readonly SecDisclosureFinding[];
}

async function bootKernel(
  cwd: string,
  mode: "dev" | "build" | "deploy",
  config: EverYml,
): Promise<BootKernelResult> {
  const projected = selectionFromEverYml(config);
  if (!projected.ok) {
    throw new Error(`invalid ever.yml generation-layer config: ${projected.error}`);
  }
  // OPT-IN Flue runtime (044, T030): recognize the ever.yml Flue selection (`providers.agent: flue` /
  // `runtime: flue`) + its `runtime.flue` options block and canonicalize it into the `runtime:`
  // selection LAYER — strictly ADDITIVE. NOT selected ⇒ a no-op (native default); an invalid
  // runtime.flue block is surfaced loudly rather than silently dropped (CL-3 fails closed downstream).
  const flue = flueSelectionFromEverYml(config);
  if (!flue.ok) {
    throw new Error(`invalid ever.yml runtime config: ${flue.error}`);
  }
  // Parse the OPTIONAL `ever.yml` `layout:` block (036) and thread it onto the SAME selection the
  // generation-layer projection (037) produced — so the always-on layout resolver consults it once at
  // boot. ABSENT ⇒ omitted (pure auto-detect; an ever.yml without `layout:` stays a no-op here).
  const layout = parseLayoutOverrides(config);
  // Parse the OPTIONAL `ever.yml` `compliance:` block (039) and thread it onto the SAME selection so the
  // ALWAYS-ON native risk-tier governance resolver reads it ONCE at boot (the kernel never opens ever.yml,
  // Principle 1). ABSENT ⇒ omitted ⇒ the engine resolves the default tier `standard` (FR-002) — additive:
  // an ever.yml without `compliance:` is a no-op here. An invalid `risk_tier` is rejected at kernel
  // selection construction (FR-016), surfaced through the verb's boot-failure path.
  const compliance = parseCompliancePolicy(config);
  // The ever.yml `extensions:` opt-in list (the kernel reads it to gate which contributions register).
  // Threaded onto the selection so the host-side manifest bridge (045 T039) can see which
  // compatibility plugin the operator opted into. ABSENT ⇒ [] (no opt-in, no bridge — additive).
  const extensions = extensionsFromConfig(config);
  // Parse the OPTIONAL `ever.yml` `compliance_sec:` block (047) and thread it onto the SAME selection so
  // the opt-in SEC compliance framework — when its token is listed in `compliance.frameworks` — reads its
  // own package-owned options ONCE at boot. SEPARATE from the 039 `compliance:` block so no SEC type
  // crosses @ever-zero/core or the 039 engine seam (NFR-006); passed VERBATIM (the package validates it, not
  // the host). ABSENT ⇒ omitted (additive — an ever.yml without `compliance_sec:` is a no-op here; FR-002).
  const complianceSec = parseSecCompliance(config);
  // Project the base selection (037 generation-layer + the OPT-IN Flue `runtime:` layer (044) when
  // selected + 036 layout + 039 compliance + 047 compliance_sec + the opt-in extension list). All compose
  // on the SAME selection surface (strictly additive). The Flue `runtime:` layer merges its
  // `providers`/`secrets` over the generation-layer projection and wins only when Flue is explicitly
  // selected (NOT selected ⇒ `flue.selection` is empty ⇒ a no-op for the native default).
  // The OPTIONAL `secrets.provider:` backend selection (051, FR-005): thread it onto the kernel's
  // `providers.secrets` LAYER — the same host→kernel hand-off as every other layer — and strip the
  // reserved `provider` key out of the by-name reference map (it is a selection token, not a secret
  // reference). ABSENT ⇒ no layer ⇒ the kernel binds today's env default (FR-001, strictly additive).
  // Ever One parity R104: `secrets.provider: ever-one` selects Ever One's secret store BY PACKAGE NAME
  // (the kernel's name matching never yields `ever-one`). When the plugin is not installed in the
  // project, the CLI's BUNDLED copy joins the boot list below — the selection stays, so the kernel
  // binds exactly that backend and never silently falls back to another installed store (FR-018).
  const hostedSecrets = await everOneSecretsChoice(cwd, secretsProviderSelectionFromConfig(config));
  const secretsProviderSelection = hostedSecrets.selection;
  // The OPTIONAL `runner:` durable-backend selection (055, FR-005/FR-010): thread it onto the
  // kernel's `providers.runner` LAYER — the same host→kernel hand-off as every other layer. ABSENT
  // ⇒ no layer ⇒ the creds-free `process` default wins (FR-006, strictly additive).
  const runnerSelection = runnerSelectionFromConfig(config);
  // The OPTIONAL top-level `sandbox:` backend selection (054, FR-005/FR-006): thread it onto the
  // kernel's `providers.sandbox` LAYER — the same host→kernel hand-off as every other layer, so a
  // real `0` boot can pick among competing installed backends (and surface the typed
  // SandboxSelectionError when the selected plugin is absent). ABSENT ⇒ no layer ⇒ the kernel binds
  // the LOCKED OSS `node:vm` floor (FR-002, strictly additive).
  const sandboxSelection = sandboxSelectionFromConfig(config);
  const mergedSecretRefs: Record<string, string> = {
    ...projected.selection.secrets,
    ...flue.selection.secrets,
  };
  delete mergedSecretRefs["provider"];
  const localAgent = localAgentForBoot(config);
  const baseSelection = {
    ...projected.selection,
    extensions,
    providers: {
      ...projected.selection.providers,
      ...flue.selection.providers,
      ...(localAgent ? { agent: localAgent.provider } : {}),
      ...(secretsProviderSelection !== undefined ? { secrets: secretsProviderSelection } : {}),
      // 055: the OPTIONAL top-level `runner:` durable-backend selection — the `providers.runner`
      // LAYER (resolve-durable's RUNNER_SELECTION_LAYER). ABSENT ⇒ no layer ⇒ the kernel binds the
      // creds-free local `process` default (FR-006, strictly additive).
      ...(runnerSelection !== undefined ? { runner: runnerSelection } : {}),
      // 054: the OPTIONAL top-level `sandbox:` backend selection — the `providers.sandbox` LAYER
      // (resolve-sandbox's `selectedFor('sandbox')`). ABSENT ⇒ no layer ⇒ the kernel binds the
      // LOCKED OSS `node:vm` floor (FR-002, strictly additive).
      ...(sandboxSelection !== undefined ? { sandbox: sandboxSelection } : {}),
    },
    ...(Object.keys(mergedSecretRefs).length > 0 ? { secrets: mergedSecretRefs } : {}),
    ...(layout !== undefined ? { layout } : {}),
    ...(compliance !== undefined ? { compliance } : {}),
    ...(complianceSec !== undefined ? { compliance_sec: complianceSec } : {}),
  };
  // HOST-side opt-in manifest bridge (045 T039): when the operator selected a compatibility plugin
  // (named in `extensions:`) that recognizes a repo's external agent manifest, the HOST reads that
  // manifest and folds its declarative selection fragment (secrets BY NAME) into the selection — the
  // kernel still never opens the manifest (FR-015). GENERIC: the plugin is resolved from the catalog by
  // the selection token; no concrete plugin is named here. A native project (no compatibility plugin
  // selected) is an honest no-op — `selection` is returned unchanged (strictly additive).
  const selection = await applyManifestBridge({ root: cwd, selection: baseSelection });
  // A1 — project the OPT-IN SEC framework selection (047) into the GENERIC governance wiring the kernel
  // consumes, so `compliance.frameworks: [sec]` takes REAL runtime effect (the boot-time disclosure/
  // minimum-tier handshake + the tightened posture surface through `0 compliance show`). NOT selected ⇒
  // `null` ⇒ the bare 039 posture (additive no-op). A selected-but-uninstalled package fails loud.
  const governanceWiring = await loadSecGovernanceFrameworks(config);
  // Thread the OPTIONAL top-level `eve:` options block (043, T035) to the kernel as per-plugin options
  // keyed by the Eve runtime plugin name, so the options reach the Eve runtime at boot via
  // `RuntimeCtx.options`. ABSENT ⇒ omitted (no pluginOptions threaded; every other runtime unaffected —
  // strictly additive). Selection (035) picks WHICH runtime wins; this only CARRIES its options block.
  // The kernel still never opens ever.yml (Principle 1).
  const evePluginOptions = pluginOptionsFromEverYml(config);
  // 053 FR-009 (T029): the GENERIC options bridge — `plugins.<name>.options` (+ the top-level
  // package-name alias) threads into `pluginOptions[<name>]` for EVERY plugin uniformly, ADDITIVE
  // beside the eve-specific threading above. On a same-name collision the CANONICAL
  // `plugins.<name>.options` block wins (the generic map spreads last). The kernel validates each
  // block against the plugin's `configSchema` BEFORE import (`validateForLoad`), so a misconfigured
  // block degrades that ONE plugin — never a broken kernel (FR-017). ABSENT ⇒ omitted (a project
  // with no options block boots byte-identically — strictly additive).
  const genericOptions = genericPluginOptionsFromEverYml(config as Record<string, unknown>);
  // 050 FR-014: project `observability.exporter` onto `@ever-zero/plugin-logs`'s options block so the
  // logs plugin's `createLogsPlugin({ exporterToken })` opts out on `none` / selects the local store
  // on `otel:log-store`. Spread FIRST so an explicit `plugins.@ever-zero/plugin-logs.options` block (the
  // canonical generic bridge) still wins on a same-key collision (strictly additive).
  const logsOptions = logsPluginOptionsFromConfig(config);
  const pluginOptions =
    evePluginOptions !== undefined || genericOptions !== undefined || logsOptions !== undefined
      ? { ...evePluginOptions, ...logsOptions, ...genericOptions }
      : undefined;
  const kernel = createKernel({
    root: cwd,
    env: process.env as Record<string, unknown>,
    // The fully composed selection: the ever.yml runtime:/materialize:/secrets: projection (T038), the
    // OPT-IN Flue `runtime:` layer (044) folded into `providers`/`secrets`, the opt-in `extensions:`
    // list, the host-parsed `layout:` overrides (036), the `compliance:` governance block (039), the
    // `compliance_sec:` SEC-framework options (047), and any opt-in manifest-bridge additions (045 T039).
    // Empty/native for a project with no generation-layer / runtime / layout / compliance / extension keys
    // (the kernel's unselected-ref path), so existing boot behavior is unchanged (strictly additive —
    // 035 + 036 + 037 + 039 + 043 + 044 + 045 + 047 compose).
    selection,
    mode,
    ...(pluginOptions !== undefined ? { pluginOptions } : {}),
    // 055 FR-006: inject the full creds-free local `process` durable runner (the child-process
    // floor from @ever-zero/runtime) as the kernel's default `DurableExecutionProviderRef` rung — a
    // `runner:`-selected plugin still wins over it; with nothing selected, `0 ui`/CLI durable jobs
    // run locally with ZERO credentials over in-process pipes (OSS-only-defaults, NFR-005).
    durableProvider: createProcessDurableProvider(),
    // A1 (047 FR-001/FR-004/FR-006/FR-008): forward the host-projected OPT-IN framework contributions
    // + the mandated-audit sink so the always-on governance resolver runs the minimum-tier handshake +
    // tightens the posture. NOT selected ⇒ omitted ⇒ the bare 039 posture (strictly additive). GENERIC
    // shapes only — no SEC type crosses the kernel seam (NFR-006).
    ...(governanceWiring
      ? {
          governanceFrameworks: governanceWiring.frameworks,
          ...(governanceWiring.auditSink !== undefined
            ? { governanceAuditSink: governanceWiring.auditSink }
            : {}),
        }
      : {}),
  });
  const discovered = await kernel.discover();
  // R104: the bundled Ever One secrets plugin, when the project has no copy of its own.
  if (hostedSecrets.bundled !== undefined && !discovered.some((d) => d.name === EVER_ONE_SECRETS_PACKAGE)) {
    discovered.push(hostedSecrets.bundled);
  }
  const resolved = await kernel.boot(localAgent ? discovered.map(localAgent.bind) : discovered);
  // Surface the 047 SEC disclosure present/missing findings computed by the opt-in framework wiring so
  // `0 compliance show` can REPORT them at boot (FR-007). Empty when SEC is not selected (additive).
  return { resolved, disclosureFindings: governanceWiring?.disclosureFindings ?? [] };
}

/**
 * Resolve the AgentProvider from a boot result, or null if no provider is bound.
 *
 * The `@ever-zero/core` token is a `@ever-zero/plugin` `ProviderRef<AgentProvider>`; the kernel registry
 * resolves against its own structurally-equivalent `ProviderRef` brand. Both are the same nominal
 * contract (`@ever-zero/core` re-points the same factory) — we annotate the token as the kernel's ref
 * so `resolve<AgentProvider>` infers the concrete return type rather than `unknown`.
 */
function resolveAgent(resolved: ResolvedRuntime): AgentProvider | null {
  const ref = AgentProviderRef as unknown as KernelProviderRef<AgentProvider>;
  try {
    return resolved.registry.resolve(ref);
  } catch {
    // PROVIDER_UNRESOLVED — no agent plugin selected. Teaching verbs surface this as an error.
    return null;
  }
}

/**
 * Assemble the 041 INSTRUCTION-LAYER preamble for the booted repo (FR-005/FR-007/FR-014), reusing the
 * 036 `resolvedLayout` the kernel already produced (the SAME fs injection precedent — the kernel did
 * the read-only layout scan; we only read the recognized file BODIES). The `readBody` reader is a
 * creds-free `node:fs` read relative to `cwd`; a missing/unreadable file resolves to '' so it is treated
 * as ABSENT (never throws). Returns `null` when nothing is recognized (the greenfield zero-cost case,
 * FR-010) or when no layout is present. PURE-DATA: instruction bodies are read as DATA, never executed
 * (Principle 5). Defensive: any assembly failure yields `null` — it never blocks boot.
 */
async function assembleBootInstructions(
  cwd: string,
  layout: ProjectLayout | undefined,
  compatInstructionSources: readonly string[] = [],
): Promise<InstructionPreamble | null> {
  if (!layout) return null;
  // The injected read-only reader: read a located repo-relative path under `cwd` as DATA (Principle 5).
  // A trailing-slash (directory) path or a missing/unreadable file resolves to '' ⇒ treated as ABSENT.
  const readBody = (rel: string) => async (): Promise<string> => {
    if (rel.endsWith("/")) return "";
    try {
      return await fsp.readFile(nodePath.join(cwd, rel), "utf8");
    } catch {
      return "";
    }
  };
  // 041 (FR-003/FR-004): parse the repo's unified `AGENTS.md` into routed sections so its `## Agent`
  // family folds into the served `<instructions>` block (its repo-tooling sections stay out). The parser
  // reads the recognized `AGENTS.md` alias location from the SAME 036 layout view; a repo with no
  // AGENTS.md yields `undefined` (additive no-op — nothing changes for a repo without one). Read as DATA
  // (Principle 5); any read/parse failure degrades to `undefined` and never blocks boot.
  const agentsDoc = await parseRepoAgentsDoc(cwd, layout);
  try {
    const preamble = await assembleInstructionPreamble({
      layout,
      readBody,
      ...(agentsDoc ? { agentsDoc } : {}),
    });
    // 045 FR-004: fold any recognized OPT-IN compatibility instruction SOURCES (identity → rules/duties/
    // framing, recognized AS-IS at their external-standard paths) into the SAME served preamble, APPENDED
    // after the native block so a native instruction file still wins first position. Read as DATA
    // (Principle 5). Empty when no compatibility plugin is selected (additive — the native path is
    // byte-identical).
    const folded = await foldCompatInstructions(cwd, preamble, compatInstructionSources);
    // An empty-text preamble (no instruction file recognized anywhere) is ABSENT — zero-cost (FR-010).
    return folded.text.trim().length > 0 ? folded : null;
  } catch {
    return null;
  }
}

/**
 * Fold the recognized OPT-IN compatibility instruction SOURCES into the assembled preamble (045 FR-004).
 * Reads each recognized source body (an as-is external-standard path — absolute or cwd-relative) as DATA
 * and APPENDS the non-empty ones after the native preamble text, re-deriving a stable content hash over
 * the combined text. Read-only; never executed (Principle 5). When there are no sources (no compatibility
 * plugin selected) the input preamble is returned UNCHANGED (strictly additive — the native path is
 * byte-identical). A read failure on any one source drops just that source (never blocks boot).
 */
async function foldCompatInstructions(
  cwd: string,
  preamble: InstructionPreamble,
  sources: readonly string[],
): Promise<InstructionPreamble> {
  if (sources.length === 0) return preamble;
  const bodies: string[] = [];
  const addedParts: InstructionPreamble["parts"][number][] = [];
  for (const src of sources) {
    const abs = nodePath.isAbsolute(src) ? src : nodePath.join(cwd, src);
    try {
      const body = (await fsp.readFile(abs, "utf8")).trim();
      if (body.length === 0) continue;
      bodies.push(body);
      // A recognized compatibility source enters at the fallback slot (5) — the same slot the unified
      // AGENTS.md agent sections occupy — with its as-is path recorded for attribution (reviewable).
      addedParts.push({ slot: 5, role: "fallback", from: src });
    } catch {
      /* a missing/unreadable compatibility source is dropped — never blocks boot (additive). */
    }
  }
  if (bodies.length === 0) return preamble;
  const combined = [preamble.text.trim(), ...bodies].filter((s) => s.length > 0).join("\n\n");
  // A stable, deterministic content hash over the combined served text (deterministic; identical inputs
  // ⇒ identical hash, FR-008). The native parts are preserved + the compat sources appended (reviewable).
  return {
    text: combined,
    parts: [...preamble.parts, ...addedParts],
    contentHash: hashInstructionText(combined),
  };
}

/** A small, stable djb2 hash over the served instruction text (deterministic; matches the layer intent). */
function hashInstructionText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return `oi_${h.toString(16)}`;
}

/**
 * Locate + parse the repo's unified `AGENTS.md` into an {@link AgentsDocument} (041, FR-003/FR-004).
 * Reads the recognized `AGENTS.md` alias path from the SAME 036 `ProjectLayout` view the instruction
 * assembly consults (`locate('instructions')`), falling back to a root `AGENTS.md`. PURE-DATA: the file
 * is read as DATA and parsed into routed sections (never executed, Principle 5). Returns `undefined`
 * when no `AGENTS.md` is present or it is empty (the additive no-op — a repo without one is unchanged),
 * or on any read/parse failure (defensive — never blocks boot). Creds-free `node:fs`.
 */
async function parseRepoAgentsDoc(
  cwd: string,
  layout: ProjectLayout,
): Promise<AgentsDocument | undefined> {
  // Find the recognized AGENTS.md candidate across the located `instructions` bindings; else the root.
  const located = layout
    .locate("instructions")
    .flatMap((b) => b.paths)
    .find((p) => /(?:^|[\\/])AGENTS\.md$/i.test(p));
  const rel = located ?? "AGENTS.md";
  const readBody = async (path: string): Promise<string> => {
    try {
      return await fsp.readFile(nodePath.join(cwd, path), "utf8");
    } catch {
      return "";
    }
  };
  try {
    const doc = await createAgentsDocumentParser(readBody).parse(rel);
    // A file that read as empty (absent/unreadable) contributes no sections — treat as ABSENT (additive).
    return doc.sections.length > 0 ? doc : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the `DeployOps` facade for the active environment from a command context (T047). The
 * per-environment `DeployTargetOps` is resolved from the kernel registry — `apps/cli` never names a
 * concrete target (CON-001, Principle 8). A directly-injected target (tests) takes precedence.
 *
 * The optional `hostedSettings` source is the LIVE leg of `0 pull` (FR-008): when wired, the pull's
 * LOCAL merge reconciles the hosted project's settings into ever.yml as a by-NAME data diff. It is
 * env-gated by the caller (it needs the login token + a hosted endpoint); when absent, `0 pull`
 * performs the deterministic LOCAL reconcile only. A loopback hosted-settings server (CLI fake F6)
 * supplies this source with no credential — the SAME merge path the live fetch drives.
 */
export function resolveDeployOps(
  ctx: CommandContext,
  target?: DeployOpsDeps["target"],
  hostedSettings?: DeployOpsDeps["hostedSettings"],
  nodeFallback?: DeployOpsDeps["nodeFallback"],
  domainsProvider?: DeployOpsDeps["domainsProvider"],
): DeployOps {
  return new DeployOps({
    // The hosted (Ever One) domains provider for `0 domains` on a repo linked to Ever One (R151).
    ...(domainsProvider !== undefined ? { domainsProvider } : {}),
    cwd: ctx.cwd,
    resolved: ctx.resolved,
    ...(target !== undefined ? { target } : {}),
    ...(hostedSettings !== undefined ? { hostedSettings } : {}),
    // The OSS creds-free node ops fallback (the REF-MISMATCH fix): used by `resolveTarget` ONLY when the
    // booted registry binds no `DeployTargetOpsRef`, so `0 deploy` works out-of-box (OSS-only defaults).
    ...(nodeFallback !== undefined ? { nodeFallback } : {}),
    // 049 FR-005 — record a Deployment row at the deploy chokepoint through the local DeployStore
    // (`ever.output/deployments.json`, creds-free). BEST-EFFORT: a persist failure is logged through
    // the structured ctx logger and NEVER fails the deploy (NFR-006). Strictly additive — the
    // `DeployTarget.deploy()` socket + every provider body are untouched (the wrap lives in DeployOps).
    store: createLocalDeployStore(ctx.cwd),
    targetName: ctx.deployTargetType,
    source: "cli",
    recordLog: ctx.log,
  });
}

/**
 * The Ever One hosted bundle (Ever One parity R150/R151) for a repo linked to Ever One — its
 * `link.target` / `deploy:` token is `ever` (or `ever-one`) — else `undefined`. LAZY: nothing is read
 * or requested until a member is used, and a missing link / login surfaces from THAT call as
 * `NotLinkedToEverOneError` / `EverOneNotLoggedInError`. Loaded with a DYNAMIC import (like the OSS
 * node bridge) so the ops layer carries no static edge to a concrete deploy target.
 */
export interface EverOneHostedBundle {
  readonly ops: DeployTargetOps & { readonly hosted: true };
  readonly deployments: DeploymentsProvider;
  readonly logs: EverLogsProvider;
  readonly domains: EverDomainsProvider;
}

/**
 * Resolve the hosted bundle (see {@link EverOneHostedBundle}). Precedence note: `0 deploy` & co.
 * use it only when the registry binds no deploy target (like the node fallback); `0 logs` prefers a
 * boot-bound LogsProvider; `0 deployments` and `0 domains` prefer the HOSTED provider for a repo linked
 * to Ever One (the dashboard plugin always binds a LOCAL domains default, which must not shadow it).
 */
export async function resolveEverOneHosted(ctx: CommandContext): Promise<EverOneHostedBundle | undefined> {
  if (!isEverOneTarget(ctx.deployTargetType)) return undefined;
  interface DeployEverModule {
    lazyEverOneBundle(o: Record<string, unknown>): EverOneHostedBundle;
  }
  try {
    const mod = (await import("@ever-zero/deploy-ever")) as unknown as DeployEverModule;
    if (typeof mod.lazyEverOneBundle !== "function") return undefined;
    const deps = ctx.everOne ?? {};
    return mod.lazyEverOneBundle({
      cwd: ctx.cwd,
      ...(deps.store !== undefined ? { store: deps.store } : {}),
      ...(deps.env !== undefined ? { env: deps.env } : {}),
      ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
      ...(deps.currentBranch !== undefined ? { currentBranch: deps.currentBranch } : {}),
    });
  } catch {
    // The Ever One target is not resolvable in this checkout — the caller falls back to the typed
    // not-provisioned path (honest gating; never a fabricated success).
    return undefined;
  }
}

/**
 * Resolve the {@link DeployOps} facade WITH the OSS creds-free node fallback wired in — the single
 * source of truth for the deploy FAMILY (not just `0 deploy`). The ops verbs `promote`/`rollback`/
 * `inspect`/`logs`/`alias` must reach their REAL logic OUT-OF-BOX creds-free, exactly like `0 deploy`:
 * the `resolveRender` guard's render-not-found (exit 4), the previous-production-render lookup's
 * "nothing to roll back to" (exit 3), the provenance traces, the local alias/inspect reports. Before
 * this helper those verbs called `resolveDeployOps(ctx)` with NO `nodeFallback`, so they threw
 * `deploy-target-not-provisioned` (exit 1) BEFORE ever reaching that logic — a real gap end-to-end
 * user-flow testing surfaced (only `0 deploy` wired the fallback).
 *
 * The node fallback is resolved ONLY for the OSS `node` target type (the default, or an explicit
 * `targetType` a caller computed from a `--target-type` flag). A non-node selection (vercel/…) gets
 * NO node fallback — it errors clearly when its opt-in package is not bound (OSS-only defaults, the
 * opt-in contract is UNCHANGED). `resolveTarget` uses the fallback ONLY when the booted registry binds
 * no `DeployTargetOpsRef`, so a real bound target still wins — this is strictly additive.
 */
export async function resolveDeployOpsWithNodeFallback(
  ctx: CommandContext,
  opts: {
    /** Explicit target type (e.g. a deploy command's `--target-type` resolution); default `ctx.deployTargetType ?? node`. */
    targetType?: string;
    target?: DeployOpsDeps["target"];
    hostedSettings?: DeployOpsDeps["hostedSettings"];
    /** Resolve the committed Tier-0 heads the node fallback bakes + serves (the `0 deploy` path passes the plan's routes). */
    tier0RoutesFor?: (
      render: ImmutableRender,
    ) => ReadonlyArray<{ route: string; html: string }> | Promise<ReadonlyArray<{ route: string; html: string }>>;
  } = {},
): Promise<DeployOps> {
  const targetType = opts.targetType ?? ctx.deployTargetType ?? OSS_DEFAULT_DEPLOY_TARGET_TYPE;
  // Ever One (parity R150/R151): a repo whose target is `ever` falls back to the bundled hosted
  // ops (deploy/promote/rollback/inspect/logs/domains over Ever One's /v1) — like the OSS node default,
  // used ONLY when the booted registry binds no target (a real bound target still wins).
  if (isEverOneTarget(targetType)) {
    const hosted = await resolveEverOneHosted({ ...ctx, deployTargetType: targetType });
    return resolveDeployOps(ctx, opts.target, opts.hostedSettings, hosted?.ops);
  }
  const nodeFallback =
    targetType === OSS_DEFAULT_DEPLOY_TARGET_TYPE
      ? await resolveNodeDeployOps({
          cwd: ctx.cwd,
          ...(opts.tier0RoutesFor ? { tier0RoutesFor: opts.tier0RoutesFor } : {}),
        })
      : undefined;
  return resolveDeployOps(ctx, opts.target, opts.hostedSettings, nodeFallback);
}

/**
 * Resolve the READ-FIRST `DeploymentsProvider` for `0 deployments` / the dashboard (049 FR-003,
 * NFR-010): the kernel-bound `DeploymentsProviderRef` winner when one resolved at boot (a hosted/
 * self-host target's durable provider), else the CREDS-FREE DEFAULT over the local `DeployStore`
 * (`ever.output/deployments.json`, 049 FR-024) — so a local project with recorded deploys sees its
 * history with zero cloud credentials, and an empty store is an honest `[]`, never an error.
 * A directly-injected provider (tests) takes precedence, mirroring {@link resolveDeployOps}.
 */
export function resolveDeploymentsProvider(
  ctx: CommandContext,
  provider?: DeploymentsProvider,
): DeploymentsProvider {
  if (provider !== undefined) return provider;
  if (ctx.resolved !== null) {
    try {
      const ref = DeploymentsProviderRef as unknown as KernelProviderRef<DeploymentsProvider>;
      return ctx.resolved.registry.resolve(ref);
    } catch {
      /* PROVIDER_UNRESOLVED — no hosted provider bound; fall through to the creds-free default. */
    }
  }
  return createDefaultDeploymentsProvider({ cwd: ctx.cwd });
}

/**
 * Resolve the boot-resolved SECRETS BACKEND for `0 env` / `0 secret` / the dashboard bindings
 * (051-secrets-providers, FR-007/FR-014): the kernel's `ResolvedRuntime.secrets` — the ONE active
 * `SecretsProviderRef` winner (chain: plugin > `KernelOptions.secretsProvider` > env, FR-002) —
 * or `null` when boot was skipped/failed. A directly-injected resolution (tests) takes precedence,
 * mirroring {@link resolveDeploymentsProvider}. Read-only: resolution happened ONCE at boot
 * (NFR-007); this helper never re-resolves.
 */
export function resolveSecretsBackend(
  ctx: Pick<CommandContext, "resolved">,
  injected?: SecretsResolution,
): SecretsResolution | null {
  if (injected !== undefined) return injected;
  return ctx.resolved?.secrets ?? null;
}

/**
 * The SELECTED secrets backend to thread into `EverYmlEnvOps` (051 FR-014): the resolved provider
 * ONLY when a PLUGIN backend won `SecretsProviderRef` (a real `secrets.provider:` selection / an
 * installed backend). With no selected backend this returns `undefined`, so `0 env run`/`0 env pull
 * --resolve` keep the creds-free `LocalDevSecretsProvider` fallback EXACTLY as before (the FR-014
 * no-selection behavior — the env default must not shadow the local `.ever/secrets.local.json`
 * dev store).
 */
export function selectedSecretsProviderFor(
  ctx: Pick<CommandContext, "resolved">,
): SecretsProvider | undefined {
  const resolution = resolveSecretsBackend(ctx);
  return resolution !== null && resolution.source === "plugin" ? resolution.provider : undefined;
}

/** The Ever One secrets backend's package (R104). */
export const EVER_ONE_SECRETS_PACKAGE = "@ever-zero/provider-secrets-ever-one";

/** The `secrets.provider:` values that mean Ever One's store (R104) — not the local sealed `ever`. */
export const EVER_ONE_SECRETS_SELECTIONS: readonly string[] = [
  "ever-one",
  "provider-secrets-ever-one",
  "@ever-zero/provider-secrets-ever-one",
];

/** How a `secrets.provider:` selection reaches the kernel (see {@link everOneSecretsChoice}). */
export interface SecretsSelectionChoice {
  readonly selection: string | undefined;
  /** The CLI's bundled Ever One plugin, with its real manifest — the boot adds it when the project has no copy. */
  readonly bundled?: DiscoveredPlugin;
  /** Why the bundled copy could not load (reported by `0 env` instead of a silent fallback). */
  readonly loadError?: string;
}

/**
 * Decide how a `secrets.provider:` selection reaches the kernel (R104). Any non-Ever One value passes
 * through unchanged. An Ever One value is always selected BY PACKAGE NAME (`provider-secrets-ever-one`,
 * which the kernel's name matching does find), and the CLI's BUNDLED plugin is always offered, with
 * its real manifest (`needs` included). The boot adds it only when discovery found no copy in the
 * project, so an installed copy wins and the selection always holds. If even the bundled copy cannot
 * load, the selection still stands, boot fails LOUD with the typed selection error, and `loadError`
 * says why (never a silent fallback — 051 FR-018).
 */
export async function everOneSecretsChoice(
  _cwd: string,
  selection: string | undefined,
): Promise<SecretsSelectionChoice> {
  if (selection === undefined || !EVER_ONE_SECRETS_SELECTIONS.includes(selection.toLowerCase())) return { selection };
  const chosen = "provider-secrets-ever-one";
  try {
    const mod = (await import("@ever-zero/provider-secrets-ever-one")) as unknown as {
      default?: Awaited<ReturnType<DiscoveredPlugin["load"]>>;
      EVER_ONE_SECRETS_MANIFEST?: { name: string; provides: readonly string[]; needs: { secrets: readonly string[]; net: readonly string[] } };
    };
    const plugin = mod.default;
    const manifest = mod.EVER_ONE_SECRETS_MANIFEST;
    if (plugin === undefined || manifest === undefined) {
      return { selection: chosen, loadError: "the bundled @ever-zero/provider-secrets-ever-one has no plugin export" };
    }
    return {
      selection: chosen,
      bundled: {
        name: EVER_ONE_SECRETS_PACKAGE,
        manifest: {
          name: manifest.name,
          provides: [...manifest.provides],
          needs: { secrets: [...manifest.needs.secrets], net: [...manifest.needs.net] },
        },
        load: async () => plugin,
      },
    };
  } catch (err) {
    return { selection: chosen, loadError: `the bundled @ever-zero/provider-secrets-ever-one could not load: ${String(err)}` };
  }
}

/**
 * 051 FR-018 / R104 — when `ever.yml` selects a secrets backend (`secrets.provider:`, any value) but no
 * plugin backend bound (the boot failed, or the plugin could not load), the backend and the reason;
 * `undefined` otherwise. `0 env run`, `0 env pull --resolve` and `0 pull --resolve` refuse on it
 * instead of silently resolving from the LOCAL dev store. (The kernel itself never binds the env
 * default for a selection, so a selection with no plugin winner always means "not bound".)
 */
export async function unboundSecretsBackend(
  ctx: Pick<CommandContext, "resolved" | "config" | "cwd">,
): Promise<{ backend: string; reason: string } | undefined> {
  const selection = secretsProviderSelectionFromConfig(ctx.config);
  if (selection === undefined || selectedSecretsProviderFor(ctx) !== undefined) return undefined;
  const choice = await everOneSecretsChoice(ctx.cwd, selection);
  const backend = choice.selection === "provider-secrets-ever-one" ? "ever-one" : selection;
  return {
    backend,
    reason: choice.loadError ?? `secrets.provider "${selection}" did not bind — the boot failed (\`0 check\` shows why)`,
  };
}

/**
 * The OSS default deploy target type — `node` (bundled + discoverable creds-free). Used when ever.yml
 * carries no deploy token at all (OSS-only defaults; vercel/cloudflare/aws are opt-in tokens).
 */
const OSS_DEFAULT_DEPLOY_TARGET_TYPE = "node";

/**
 * Resolve the declarative deploy TARGET TYPE from ever.yml ONCE at boot (§75.3), honoring the
 * `deploy:` token. Recognized forms (first match wins, all DATA — the kernel never opens ever.yml):
 *   - a bare top-level token `deploy: node` (a string value), or
 *   - the `deploy.target: node` block, or
 *   - the conventional `target:` / `link.target` selection (reused via {@link planTarget}).
 * ABSENT ⇒ the OSS default `node` (additive — an ever.yml without a deploy token stays the node default).
 * A `@ever-zero/deploy-<type>` package value is normalized to its short `<type>` so the catalog lines up.
 */
export function resolveDeployTargetType(config: EverYml): string {
  const deployRaw = (config as { deploy?: unknown }).deploy;
  // `deploy: node` — a bare string token.
  if (typeof deployRaw === "string" && deployRaw.trim().length > 0) {
    return normalizeDeployToken(deployRaw.trim());
  }
  // `deploy:\n  target: node` — the block form.
  if (deployRaw && typeof deployRaw === "object" && !Array.isArray(deployRaw)) {
    const t = (deployRaw as Record<string, unknown>)["target"];
    if (typeof t === "string" && t.trim().length > 0) return normalizeDeployToken(t.trim());
  }
  // The conventional `target:` / `link.target` selection (reuse planTarget's token read).
  const planned = planTarget(config);
  if (planned !== null && planned.trim().length > 0) return normalizeDeployToken(planned.trim());
  return OSS_DEFAULT_DEPLOY_TARGET_TYPE;
}

/** Normalize a deploy token to its short target-type (`@ever-zero/deploy-node` → `node`). */
function normalizeDeployToken(token: string): string {
  const m = /^@ever-zero\/deploy-(.+)$/.exec(token);
  return m ? m[1]! : token;
}

/** Assemble the `CommandContext` for a verb. Boots the kernel unless `skipBoot` is set. */
export async function makeContext(opts: BootOptions): Promise<CommandContext> {
  const repo = await resolveRepoContext(opts.cwd);
  const journal = new TeachingJournalStore(opts.cwd);
  // The default Git data-plane is the creds-free LOCAL universal floor bound to this working dir.
  const gitProvider = resolveTeachingGit(opts.cwd);
  const log = (line: string): void => {
    process.stdout.write(line + "\n");
  };

  // Resolve the effective config, applying a `--profile` overlay on top of ever.yml when selected
  // (FR-021). The overlay is declarative; secrets stay by name (resolveWithProfile enforces it).
  const base = await readEverYml(opts.cwd);
  const { config, profile } = await resolveWithProfile(opts.cwd, base, opts.profile);

  if (opts.skipBoot || !repo.isEverRepo) {
    // No boot ⇒ no model. Read-only verbs (the skipBoot path) never touch the agent, and a non-Ever Zero
    // dir is gated before any teach runs (`not-an-ever-repo`), so the floor is unnecessary here — the
    // agent normally stays null.
    //
    // EXCEPTION — a FOREIGN SOURCE APP (a detected Next/Astro dir that is not yet an Ever Zero repo) is the
    // VALID target of `0 migrate` (015 FR-001): the migration READS the source and WRITES a data repo,
    // so it needs the deterministic OFFLINE floor to distill its extract pass even though there is no
    // Ever Zero anchor to boot. Without this, `0 migrate` over a real Next app failed the `no-agent` gate and
    // could never run on the very app it exists to migrate. We bind the creds-free floor for that case
    // (Principle 8) — strictly additive: an empty/has-content dir still gets `agent: null`.
    const isForeignSourceApp = !repo.isEverRepo && repo.detectedApp !== null;
    const floorAgent = !opts.skipBoot && isForeignSourceApp ? makeOfflineAgent() : null;
    return {
      cwd: opts.cwd,
      isEverRepo: repo.isEverRepo,
      repo,
      agent: floorAgent,
      agentOffline: floorAgent !== null,
      resolved: null,
      journal,
      git: gitProvider,
      config,
      profile,
      deployTargetType: resolveDeployTargetType(config),
      // No boot ⇒ no resolved layout, so no instruction layer is assembled here (the read-only verbs
      // never render through the live prompt path). The migrate floor renders its own intent text only.
      instructionPreamble: null,
      // No boot ⇒ the 047 disclosure validation never runs (it needs the SEC framework wiring). Empty.
      secDisclosures: [],
      // No boot ⇒ no compatibility recognition folded (the read-only verbs never serve through the prompt path).
      compatRecognition: EMPTY_COMPAT_RECOGNITION,
      log,
    };
  }

  let resolved: ResolvedRuntime | null = null;
  let agent: AgentProvider | null = null;
  let secDisclosures: readonly SecDisclosureFinding[] = [];
  try {
    // Boot against the selection projected from the EFFECTIVE config (ever.yml + any --profile
    // overlay), so a `runtime:`/`materialize:` block arms the generation seams (T038, 035 + 037) and
    // a `layout:` block (036) narrows where each concept is recognized.
    const boot = await bootKernel(opts.cwd, opts.mode ?? "dev", config);
    resolved = boot.resolved;
    // 047 FR-007: carry the boot-time SEC disclosure present/missing findings so `0 compliance show`
    // can REPORT them (empty when SEC is not selected — additive).
    secDisclosures = boot.disclosureFindings;
    agent = resolveAgent(resolved);
  } catch {
    // A boot failure is surfaced by the verb; the context still carries the repo gate.
    resolved = null;
    agent = null;
  }

  // OFFLINE FLOOR (gap #1, Principle 8): when no real, model-backed AgentProvider resolved (the common
  // zero-config checkout, or a boot that bound no agent plugin), bind the deterministic creds-free
  // floor so `ctx.agent` is NEVER null inside an Ever Zero repo. This is what makes the entire teaching family
  // (fact/correct/forget, prefer/always/never/tone, learn, loop, replay, migrate, review, connect) work
  // OUT OF BOX with no model configured. An explicitly offline local provider can bind this same floor.
  const agentOffline = agent === null || agent instanceof OfflineAgent;
  if (agent === null) agent = makeOfflineAgent();

  // 045 FR-004: recognize an OPT-IN compatibility repo on boot (gated on the `extensions:` selection)
  // and fold its recognized concept locations into the live consumers — its instruction SOURCES flow
  // into the served preamble below. An honest NO-OP for a native project (empty recognition, additive).
  let compatRecognition = EMPTY_COMPAT_RECOGNITION;
  try {
    compatRecognition = await recognizeCompat({
      root: opts.cwd,
      extensions: extensionsFromConfig(config),
    });
  } catch {
    compatRecognition = EMPTY_COMPAT_RECOGNITION; // recognition never blocks boot (honest no-op).
  }

  // INSTRUCTION LAYER (041 FR-007/FR-014): fold the recognized instruction files into ONE preamble over
  // the SAME 036 `resolvedLayout` the kernel already produced (no parallel fs scan), using a creds-free
  // read-only `readBody`. `null` when nothing is recognized (the greenfield zero-cost case, FR-010). The
  // recognized OPT-IN compatibility instruction sources (045) are folded in as additional served sources.
  const instructionPreamble = await assembleBootInstructions(
    opts.cwd,
    resolved?.resolvedLayout,
    compatInstructionPaths(compatRecognition),
  );

  return {
    cwd: opts.cwd,
    isEverRepo: repo.isEverRepo,
    repo,
    agent,
    agentOffline,
    resolved,
    journal,
    git: gitProvider,
    config,
    profile,
    deployTargetType: resolveDeployTargetType(config),
    instructionPreamble,
    secDisclosures,
    compatRecognition,
    log,
  };
}
