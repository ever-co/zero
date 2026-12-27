/**
 * Build a real {@link CommandContext} bound to the LIVE agent for the L5/L6 command tests.
 *
 * The CLI verbs run against a `CommandContext` the kernel-bridge assembles at boot. The LIVE tests
 * need the SAME context — real journal store, real LOCAL git data-plane (`@ever-zero/git-generic` over
 * isomorphic-git, creds-free), a real Ever Zero repo on disk — but with the kernel-resolved `agent`
 * REPLACED by the live `AiSdkAgent` (the kernel can't resolve it here: `@ever-zero/provider-ai-sdk` is not
 * a dependency of `ever-zero-cli`). So this mirrors `makeContext`'s non-boot assembly and injects the
 * live agent, with `agentOffline: false` (it is a REAL model-backed provider, not the offline floor).
 *
 * `resolved` is a non-null sentinel so the loop/replay repo-gate (`ctx.resolved === null` ⇒ refuse)
 * passes; those verbs only read `ctx.agent`/`ctx.journal`/`ctx.cwd`, never the boot result's internals.
 */

import * as path from "node:path";
import { promises as fs } from "node:fs";
import type { AgentProvider } from "@ever-zero/core";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { resolveTeachingGit } from "../../src/git-bridge.js";
import { resolveRepoContext } from "../../src/repo-context.js";

/** Materialize a fresh Ever Zero repo (`.ever/journal` + `ever.yml`) under a tmp dir. */
export async function makeEverRepo(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
  await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
}

/** Assemble a real CommandContext for `dir`, bound to the live `agent` (a real model-backed provider). */
export async function liveContext(dir: string, agent: AgentProvider): Promise<CommandContext> {
  const repo = await resolveRepoContext(dir);
  const lines: string[] = [];
  return {
    cwd: dir,
    isEverRepo: repo.isEverRepo,
    repo,
    agent,
    agentOffline: false, // a REAL model-backed provider, not the deterministic offline floor.
    resolved: {} as never, // non-null sentinel so the loop/replay repo gate passes.
    journal: new TeachingJournalStore(dir),
    git: resolveTeachingGit(dir),
    config: {},
    profile: null,
    log: (line: string): void => {
      lines.push(line);
    },
  };
}
