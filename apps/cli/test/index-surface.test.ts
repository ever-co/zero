/**
 * Barrel-surface guardrails for `0` (apps/cli) — the `exports["."]` library entry (`src/index.ts`).
 *
 * The barrel is what tests and embedders import to drive `0` programmatically. These tests are
 * additive: they lock the PUBLIC surface so an accidental future removal or rename is caught, and
 * they assert that each re-export keeps REFERENTIAL identity with its source module (no shadow copy
 * has drifted in). They add coverage to a module that previously had none — they do not change any
 * observable behavior.
 */

import { describe, expect, it } from "vitest";

import * as barrel from "../src/index.js";

// Source modules the barrel re-exports from — used for the referential-identity checks below.
import { resolveAuthor as srcResolveAuthor, UNKNOWN_AUTHOR as srcUnknownAuthor } from "../src/author.js";
import {
  resolvePluginPackage as srcResolvePluginPackage,
  PLUGIN_PACKAGE_PREFIX as srcPrefix,
} from "../src/package-name.js";
import { COMMAND_SURFACE as srcCommandSurface, findVerb as srcFindVerb } from "../src/command-surface.js";
import { parseLoopBudget as srcParseLoopBudget } from "../src/loop-budget.js";
import { decideBareBranch as srcDecideBareBranch } from "../src/dispatch.js";
import { DeployTargetNotProvisionedError as srcDeployTargetNotProvisionedError } from "../src/ops/deploy-ops.js";

describe("barrel public surface (src/index.ts)", () => {
  it("publishes the documented VERSION marker", () => {
    expect(barrel.VERSION).toBe("0.0.0");
  });

  it("re-exports the command-surface catalog and its query helper", () => {
    expect(barrel.COMMAND_SURFACE).toBe(srcCommandSurface);
    expect(barrel.findVerb).toBe(srcFindVerb);
  });

  it("re-exports the LoopBudget parser and the bare-branch decision (identity preserved)", () => {
    expect(barrel.parseLoopBudget).toBe(srcParseLoopBudget);
    expect(barrel.decideBareBranch).toBe(srcDecideBareBranch);
  });

  it("re-exports the cross-platform author resolver (provenance helpers)", () => {
    expect(barrel.resolveAuthor).toBe(srcResolveAuthor);
    expect(barrel.UNKNOWN_AUTHOR).toBe(srcUnknownAuthor);
    // Sanity: the resolver still works through the barrel surface.
    expect(barrel.resolveAuthor({ USER: "ada" })).toBe("ada");
    expect(barrel.resolveAuthor({})).toBe(barrel.UNKNOWN_AUTHOR);
  });

  it("re-exports the short-name → package-name mapping shared by add/remove", () => {
    expect(barrel.resolvePluginPackage).toBe(srcResolvePluginPackage);
    expect(barrel.PLUGIN_PACKAGE_PREFIX).toBe(srcPrefix);
    // Sanity: the mapping still works through the barrel surface — catalog-first now resolves the
    // curated alias `ui` to its REAL @ever-zero/* package, an already-qualified name passes through, and
    // an unknown bare name falls back to the community `ever-plugin-<name>` convention.
    expect(barrel.resolvePluginPackage("ui")).toBe("@ever-zero/plugin-ui");
    expect(barrel.resolvePluginPackage("ever-plugin-ui")).toBe("ever-plugin-ui");
    expect(barrel.resolvePluginPackage("totally-unknown")).toBe("ever-plugin-totally-unknown");
  });

  it("exposes the kernel bridge, the ever.yml editor, and the memory primitive", () => {
    expect(typeof barrel.makeContext).toBe("function");
    expect(typeof barrel.resolveDeployOps).toBe("function");
    expect(typeof barrel.readEverYml).toBe("function");
    expect(typeof barrel.writeEverYml).toBe("function");
    expect(typeof barrel.RepoMemoryOps).toBe("function");
  });

  it("exposes the console surface (gate, registry, host, session, turn loop, footer, launcher)", () => {
    expect(typeof barrel.PermissionGate).toBe("function");
    expect(typeof barrel.SlashRegistry).toBe("function");
    expect(typeof barrel.ToolHost).toBe("function");
    expect(typeof barrel.SessionStore).toBe("function");
    expect(typeof barrel.runTurn).toBe("function");
    expect(typeof barrel.formatFooter).toBe("function");
    expect(typeof barrel.launchConsole).toBe("function");
  });

  it("exposes the v2 ops + console primitives (artifact, environments, deploy, plan, modes, hooks)", () => {
    expect(typeof barrel.resolveRender).toBe("function");
    expect(typeof barrel.asEnvironment).toBe("function");
    expect(typeof barrel.DeployOps).toBe("function");
    expect(typeof barrel.buildOpPlan).toBe("function");
    expect(typeof barrel.FiveModeGate).toBe("function");
    expect(typeof barrel.SubAgentRegistry).toBe("function");
    expect(typeof barrel.ConsoleHookBridge).toBe("function");
    expect(typeof barrel.CheckpointStore).toBe("function");
  });

  it("re-exports the typed DeployTargetNotProvisionedError (identity preserved)", () => {
    expect(barrel.DeployTargetNotProvisionedError).toBe(srcDeployTargetNotProvisionedError);
    // Sanity: the typed discriminant survives the barrel re-export.
    const err = new barrel.DeployTargetNotProvisionedError();
    expect(err).toBeInstanceOf(barrel.DeployTargetNotProvisionedError);
    expect(err.code).toBe("deploy-target-not-provisioned");
  });

  it("exposes the 0 CLI plugin as the default-re-exported member", () => {
    expect(barrel.everCliPlugin).toBeTruthy();
  });
});
