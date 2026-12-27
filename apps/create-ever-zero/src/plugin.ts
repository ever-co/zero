/**
 * create-ever-zero — the Ever Zero plugin definition (§31/§32, §73; spec 001-plugin-kernel).
 *
 * The scaffolder is primarily a standalone `npx create-ever-zero` binary (NFR-006, D1), but it also
 * authors a real `EverPlugin` so the on-ramp surface is reachable from the `0` binary's plugin
 * kernel: it CONTRIBUTES the `create-ever-zero` command to the accumulating `CommandPoint` (§32), and
 * PROVIDES the isomorphic-git-backed commit provider for the swappable `GitProviderRef` (D7,
 * Principle 8). Exactly one provider wins per ref; many command contributions coexist.
 *
 * `definePlugin` is a typed identity helper — importing this module is side-effect-free and the
 * manifest can be read without execution (FR-012, FR-020). No work runs here.
 */

import {
  definePlugin,
  CommandPoint,
  GitProviderRef,
  type CommandContribution,
  type EverPlugin,
  type GitProvider,
} from "@ever-zero/plugin";
import { defaultGitProvider } from "./git/provider.js";
import { runScaffolder } from "./scaffolder.js";

/** The CLI command this plugin surfaces at the `0` CLI surface (accumulates on `CommandPoint`). */
const createEverCommand: CommandContribution = {
  name: "create-ever-zero",
  // `run` matches the accumulating point's loose `(...args) => unknown` shape; we narrow internally.
  run: (...args: unknown[]) => {
    const first = args[0];
    const name = typeof first === "string" ? first : undefined;
    return runScaffolder(name !== undefined ? { name } : {});
  },
};

/**
 * The `GitProvider` the on-ramps commit through. `defaultGitProvider` satisfies the foundation's
 * `GitProvider` (it implements the optional `resolveRef`); its extra init/commit methods are an
 * additive local capability (see ./git/provider.ts). Typed as `GitProvider` to bind the ref.
 */
const gitProvider: GitProvider = defaultGitProvider;

const plugin: EverPlugin = definePlugin({
  name: "create-ever-zero",
  provides: [
    {
      ref: GitProviderRef,
      impl: gitProvider,
      lifetime: "singleton",
    },
  ],
  register(reg) {
    reg.get(CommandPoint).add(createEverCommand);
  },
});

export default plugin;
