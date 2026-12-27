/**
 * @ever-zero/plugin-runtime-eve · test/plugin.test.ts — T006 (RED-first over the plugin entrypoint).
 *
 * Role under test: the default export is a `definePlugin` value that PROVIDES the @ever-zero/core
 *   `AgentRuntimeRef` token (id `@ever-zero/core:agent-runtime`) with the Eve `RuntimeProvider`. The plugin
 *   is OPT-IN (mints no token of its own; absent from any default set; binds EXACTLY one ref) and
 *   ADDITIVE (re-exporting/using the landed seams removes/renames nothing). The `provides` factory
 *   builds an `EveRuntimeProvider` over `parseEveConfig(ctx)` + the boot `RuntimeCtx`.
 *
 * FR/CON: FR-001 (provide the runtime seam), FR-002/FR-015 (additive — only `provides`), §32 (one
 *   winner per ref), Constitution P8 (a swappable plugin — selecting it touches no core), P9
 *   (secrets by name; least-privilege `needs` in package.json `ever.needs`).
 *
 * TDD: the registration shape is already real (U1), but the factory currently builds the NotImplemented
 *   stub runtime — these assertions about the BUILT runtime's behavior (capabilities, the index barrel
 *   exports) are RED until T030/T031 land. Creds-free + offline.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { AgentRuntimeRef } from "@ever-zero/core";
import type { RuntimeProvider } from "@ever-zero/core";

import plugin, {
  PLUGIN_NAME,
  VERSION,
  EVE_RUNTIME,
  EVE_NEEDS,
  EveRuntime as _EveRuntimeType,
  EveConfigSchema,
  parseEveConfig,
  EVE_REQUIRED_ARTIFACTS,
  eveRuntimeProvider,
} from "../src/index.js";
import { fakeSecret, fakeEveOptions } from "./fixtures/eve.js";

// Touch the re-exported contract type so the import is load-bearing (additive surface check).
type _Assert = _EveRuntimeType;

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// --- the default plugin: provides AgentRuntimeRef (§32 — one winner per ref) ----

describe("plugin entrypoint — provides AgentRuntimeRef (FR-001, §32)", () => {
  it("the default export is the definePlugin value, named @ever-zero/plugin-runtime-eve", () => {
    expect(plugin.name).toBe("@ever-zero/plugin-runtime-eve");
    expect(plugin.name).toBe(PLUGIN_NAME);
    expect(VERSION).toBe("0.0.0");
  });

  it("provides EXACTLY one RuntimeProvider behind AgentRuntimeRef (the @ever-zero/core token)", () => {
    expect(plugin.provides).toHaveLength(1);
    const [registration] = plugin.provides ?? [];
    expect(registration).toBe(eveRuntimeProvider);
    expect(registration?.ref).toBe(AgentRuntimeRef);
    expect(registration?.ref.id).toBe("@ever-zero/core:agent-runtime");
    expect(registration?.ref.id).toBe(EVE_RUNTIME);
  });

  it("registers the provider as a singleton (resolved once at boot, §75.3)", () => {
    const [registration] = plugin.provides ?? [];
    expect(registration?.lifetime).toBe("singleton");
  });

  it("the provider impl is a factory over the boot context (impl: (ctx) => RuntimeProvider)", () => {
    const [registration] = plugin.provides ?? [];
    expect(typeof registration?.impl).toBe("function");
  });
});

// --- opt-in: not in any default set; minimal surface --------------------------

describe("plugin entrypoint — opt-in only (never a default; NFR-001/NFR-004)", () => {
  it("binds exactly one ref (no default-set registration, no extra provides)", () => {
    expect(plugin.provides).toHaveLength(1);
  });

  it("mints no token of its own — it provides the LANDED @ever-zero/core token", () => {
    const [registration] = plugin.provides ?? [];
    // Identity: the SAME AgentRuntimeRef object @ever-zero/core exports (not a re-minted look-alike).
    expect(registration?.ref).toBe(AgentRuntimeRef);
  });

  it("declares least-privilege needs in package.json ever.needs (P9, FR-016)", () => {
    const pkg = JSON.parse(readFileSync(resolve(PKG_DIR, "package.json"), "utf8")) as {
      ever?: { provides?: string[]; needs?: { secrets?: string[] } };
    };
    expect(pkg.ever?.provides).toEqual(["@ever-zero/core:agent-runtime"]);
    expect(pkg.ever?.needs?.secrets).toContain("AI_GATEWAY_API_KEY");
    // The runtime EVE_NEEDS surface mirrors the manifest (same by-name secret allow-list).
    expect(EVE_NEEDS.secrets).toContain("AI_GATEWAY_API_KEY");
  });
});

// --- the BUILT runtime: the factory builds a working RuntimeProvider (RED until T030/T031) ---

describe("plugin entrypoint — the provided factory builds a working Eve RuntimeProvider", () => {
  it("impl(ctx) builds an EveRuntimeProvider with honest capabilities (request true)", () => {
    const [registration] = plugin.provides ?? [];
    const impl = registration?.impl as (ctx: unknown) => RuntimeProvider;
    const runtime = impl({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    // The built runtime reports honest capabilities (RED until T030 lands the getter).
    expect(runtime.capabilities.request).toBe(true);
    expect(runtime.capabilities.sessions.provided).toBe(true);
  });

  it("the factory parses the runtime.eve options once (subprocess default applied)", () => {
    const [registration] = plugin.provides ?? [];
    const impl = registration?.impl as (ctx: unknown) => RuntimeProvider;
    // An empty options block still builds a runtime (parseEveConfig applies OSS-first defaults).
    const runtime = impl({ options: {}, secret: fakeSecret() });
    expect(runtime.capabilities.request).toBe(true);
    // parseEveConfig is the same parser the factory uses (subprocess default).
    expect(parseEveConfig({}).mode).toBe("subprocess");
  });
});

// --- additive: the index barrel re-exports the documented public surface -------

describe("plugin entrypoint — additive index barrel (re-exports the documented surface)", () => {
  it("re-exports the config + manifest + schema entrypoints (downstream-stable surface)", () => {
    expect(typeof parseEveConfig).toBe("function");
    expect(typeof EVE_REQUIRED_ARTIFACTS).toBe("function");
    expect(EveConfigSchema.$id).toContain("plugin-runtime-eve.schema.json");
  });
});
