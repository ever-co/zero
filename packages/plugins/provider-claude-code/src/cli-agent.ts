/**
 * @ever-zero/provider-claude-code · cli-agent.ts — the shell-a-local-CLI {@link AgentProvider} core.
 *
 * This is the generic, vendor-free machinery that turns a locally-installed agent CLI (here:
 * Claude Code's `claude`) into an Ever Zero {@link AgentProvider}. The model is one config field of the
 * Agent, never the contract (Principle 2): we extract the prompt's intent text, run the CLI ONCE in
 * a non-interactive print mode, and wrap its stdout as the SAME minimal render-IR `Output` the
 * offline floor emits (`{ type: "Text", props: { text, title } }`) so the projection/console read it
 * with no special-casing.
 *
 * Creds-free + OSS-safe (Constitution Principle 9 / OSS-only-defaults): a local CLI is a pure local
 * process — NO network, NO Ever Zero secret (the CLI owns its own auth out-of-band). The manifest declares
 * `needs: { net: [], secrets: [] }` to match.
 *
 * INJECTABLE I/O: the actual spawn is a {@link RunCli} function defaulting to a real `execFile`. Tests
 * inject a fake `runCli` so the suite never spawns a real process and stays creds-free + deterministic.
 * The prompt is passed as an ARGUMENT (never shell-interpolated), so a hostile intent can never inject
 * a shell command.
 *
 * DEGRADE, never throw raw: a missing binary, a non-zero exit, or empty stdout each produces a
 * deterministic, schema-valid DEGRADED `Output` carrying a clear notice (mirroring the offline floor's
 * "honest dev output, not production" convention) — so a turn surfaces an actionable message instead
 * of crashing the console.
 */

import type {
  AgentProvider,
  GenOpts,
  Prompt,
  Output,
  Delta,
  PlanNode,
  StandardSchema,
} from "@ever-zero/core";
import { makeOutput, partial as coreDelta, final as coreFinal } from "@ever-zero/core";

/**
 * A permissive Standard Schema that accepts any value. The CLI provider synthesizes the plan directly
 * from the CLI's stdout (it never asks the CLI for a typed object), so it carries a passthrough
 * validator — the projection reads the plan, not the schema. Mirrors the offline floor's passthrough.
 */
const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-provider-cli",
    validate: (value: unknown) => ({ value }),
  },
};

/** Cap on the synthesized heading length so the title stays a tidy one-liner (mirrors the floor). */
const TITLE_MAX = 80;

/** The result of one CLI invocation — exit code, captured stdout, captured stderr, spawn error. */
export interface CliRunResult {
  /** The process exit code (0 = success). `null` when the process was killed by a signal. */
  readonly code: number | null;
  /** Captured stdout (the CLI's textual answer in print mode). */
  readonly stdout: string;
  /** Captured stderr (surfaced in the degraded notice on failure). */
  readonly stderr: string;
  /** A spawn-level error (e.g. ENOENT when the binary is not on PATH), if any. */
  readonly error?: { readonly code?: string; readonly message: string } | undefined;
}

/**
 * The injectable spawn seam: run `command` with `args` (the prompt is ALWAYS one of `args`, never
 * shell-interpolated) and resolve the captured outcome. NEVER rejects — a spawn failure resolves with
 * `{ error }` so the caller can degrade deterministically. The default is a real `execFile`.
 */
export type RunCli = (
  command: string,
  args: readonly string[],
  opts?: { readonly signal?: AbortSignal },
) => Promise<CliRunResult>;

/** The configurable knobs of a CLI-backed provider (the binary + how it is invoked one-shot). */
export interface CliAgentConfig {
  /** The executable name looked up on PATH (e.g. `claude`). */
  readonly command: string;
  /** A human label for the provider (used in notices), e.g. `Claude Code`. */
  readonly label: string;
  /**
   * Build the non-interactive (print/one-shot) argv for a given prompt text. The prompt is one of the
   * returned tokens — it is passed as an ARGUMENT, never interpolated into a shell string (no injection).
   */
  readonly buildArgs: (promptText: string) => readonly string[];
}

/** Deps the {@link CliAgent} runs on: its config plus the injectable spawn (defaulted by the plugin). */
export interface CliAgentDeps {
  readonly config: CliAgentConfig;
  /** The spawn seam. Defaults to {@link defaultRunCli} when the plugin constructs the agent. */
  readonly runCli: RunCli;
}

/**
 * Extract the human-readable intent text from a {@link Prompt}. Mirrors the offline floor's
 * `intentTextOf` so a teaching/console intent lowers to the SAME text the deterministic floor would
 * have echoed — the CLI then answers that text. A bare-string prompt is used verbatim.
 */
export function intentTextOf(p: Prompt): string {
  if (typeof p === "string") return p.trim();
  const intent = (p as { intent?: unknown }).intent;
  if (typeof intent === "string") return intent.trim();
  if (intent !== null && typeof intent === "object") {
    const o = intent as Record<string, unknown>;
    const parts = ["text", "goal", "body", "route", "source", "value"]
      .map((k) => o[k])
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    if (parts.length > 0) return parts.join(" — ");
  }
  return "";
}

/** Title-case + clamp the intent for a readable heading (never empty; falls back to a clear label). */
function titleFromIntent(text: string): string {
  const raw = text.replace(/\s+/g, " ").trim();
  if (raw.length === 0) return "Ever Zero — CLI Agent";
  const clamped = raw.length > TITLE_MAX ? `${raw.slice(0, TITLE_MAX - 1).trimEnd()}…` : raw;
  return clamped.replace(/\b([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/** Build the minimal one-node UI plan the projection reads (`props.text` first). */
function planFor(text: string, intentText: string): PlanNode {
  return {
    type: "Text",
    props: {
      text,
      title: titleFromIntent(intentText),
    },
  };
}

/** Build a render-IR Output from a plain text body + the intent (the title source). */
function outputFor(text: string, intentText: string, meta: Record<string, unknown>): Output {
  const base = makeOutput({ plan: planFor(text, intentText), schema: PASSTHROUGH_SCHEMA });
  // The runtime/projection read only `.plan`; the extra `meta` is inert for existing consumers (additive).
  return Object.assign(base, { meta });
}

/** The provenance/source tag a successful CLI render stamps in `meta` (host-observable). */
export const CLI_PROVENANCE_SOURCE = "ever:cli-agent";

/**
 * Synthesize the DEGRADED Output for a failed/empty CLI run: a deterministic, schema-valid plan whose
 * `props.text` is a clear, actionable notice (binary missing / non-zero exit / empty stdout). Never a
 * raw throw — the console surfaces this honestly, exactly like the offline floor's dev notice.
 */
export function degradedOutput(
  config: CliAgentConfig,
  intentText: string,
  reason: "missing" | "exit" | "empty",
  detail: string,
): Output {
  const head = `[${config.label}] could not produce a response — `;
  const body =
    reason === "missing"
      ? `the \`${config.command}\` CLI is not installed or not on PATH. Install it and re-run \`0\`, ` +
        `or pick another provider with \`0 add <provider>\`.`
      : reason === "exit"
        ? `the \`${config.command}\` CLI exited with an error${detail ? `: ${detail}` : ""}.`
        : `the \`${config.command}\` CLI returned no output${detail ? ` (${detail})` : ""}.`;
  return outputFor(`${head}${body}`, intentText, {
    cliAgent: { command: config.command, degraded: true as const, reason },
    notice: `Rendered by @ever-zero/provider-${config.command} — degraded (no live answer). NOT production.`,
  });
}

/**
 * The CLI-backed {@link AgentProvider}. `generate` shells the local binary ONCE in its configured
 * non-interactive print mode (prompt passed as an arg) and wraps stdout as the render-IR Output the
 * projection reads. `stream` wraps the one-shot generate in a `partial`→`final` pair (the CLI is
 * one-shot, exactly like the offline floor's stream).
 */
export class CliAgent implements AgentProvider {
  constructor(private readonly deps: CliAgentDeps) {}

  async generate(p: Prompt, o?: GenOpts): Promise<Output> {
    const { config, runCli } = this.deps;
    const intentText = intentTextOf(p);
    // An empty intent still runs the CLI with an empty prompt arg; but a sensible degrade is clearer.
    const promptText = intentText.length > 0 ? intentText : "(no prompt)";
    const args = config.buildArgs(promptText);
    let result: CliRunResult;
    try {
      result = await runCli(config.command, args, o?.signal ? { signal: o.signal } : {});
    } catch (err) {
      // A `runCli` that rejects (it shouldn't — the default resolves on error) is treated as a missing
      // binary degrade so a turn never crashes (defense-in-depth; mirrors the floor's fail-safe posture).
      return degradedOutput(config, intentText, "missing", (err as Error).message);
    }
    // ENOENT (or any spawn-level error) → the binary is unavailable: degrade with the install hint.
    if (result.error !== undefined) {
      const reason = result.error.code === "ENOENT" ? "missing" : "exit";
      return degradedOutput(config, intentText, reason, result.error.message);
    }
    // A non-zero exit is a real CLI error — degrade with the captured stderr (trimmed).
    if (result.code !== 0) {
      return degradedOutput(config, intentText, "exit", trimDetail(result.stderr) || `exit ${result.code}`);
    }
    const out = result.stdout.trim();
    if (out.length === 0) {
      return degradedOutput(config, intentText, "empty", trimDetail(result.stderr));
    }
    // SUCCESS: the CLI's stdout IS the answer — wrap it verbatim as the render-IR plan text.
    return outputFor(out, intentText, {
      cliAgent: { command: config.command, degraded: false as const },
      provenance: [{ source: CLI_PROVENANCE_SOURCE, ref: config.command }],
    });
  }

  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    // The CLI is one-shot, so the stream is the generate result wrapped in the partial→final shape a
    // streaming consumer expects (mirrors the offline floor's stream contract).
    const generate = this.generate.bind(this);
    return {
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        const output = await generate(p, o);
        yield coreDelta({ partialPlan: output });
        yield coreFinal(output);
      },
    };
  }
}

/** Clamp a stderr/detail snippet so a notice stays a tidy one-liner. */
function trimDetail(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
}
