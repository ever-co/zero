/**
 * E-F4 · WHOLE-PRODUCT e2e: kernel DISCOVER → BOOT, joined.
 *
 * Today the kernel's discovery and boot are tested SEPARATELY (discovery over injected/in-memory
 * plugins; boot over `discoveredFromPlugins(...)` synthetic entries). NOTHING exercises the real seam
 * end-to-end: `discoverPlugins()` scanning an actual `node_modules` on disk — reading a package's
 * `ever` manifest WITHOUT importing it, then having the DEFAULT importer resolve the package's
 * `exports` entry, dynamic-import it via a file URL, and UNWRAP the `default` export — fed STRAIGHT
 * into `kernel.boot()` so the discovered plugin's `provides` actually bind and resolve.
 *
 * This flow closes that gap with a REAL on-disk fixture package
 * (`fixtures/discover-boot/node_modules/@ever-zero/plugin-greeter`):
 *
 *   1. DISCOVER — `discoverPlugins({ root })` walks the fixture's `node_modules`, recognizes the
 *      `@ever-zero/plugin-*` name (FR-011), and reads its `ever` manifest as pure DATA (no module executed):
 *      a `DiscoveredPlugin` with the on-disk `dir` + a LAZY `load()`.
 *   2. BOOT — `createKernel(...).boot(discovered)` runs the typed lifecycle: the DEFAULT importer
 *      resolves the package.json `exports` entry, dynamic-imports the real ESM module, unwraps its
 *      `default` EverPlugin, and binds its `AgentProvider` under the real @ever-zero/core token id (§75.3).
 *   3. RESOLVE — `resolved.registry.resolve(AgentProviderRef)` returns the discovered provider, and
 *      calling it yields the plugin's canned grounded plan — proving discovery + boot are joined.
 *
 * The fixture entry is plain, dependency-free ESM (a compiled `dist` mirror): a published plugin ships
 * COMPILED JS resolvable by Node's REAL `import()`, so the entry constructs the SAME runtime shapes
 * `definePlugin`/`AgentProviderRef` produce. The kernel resolves providers by `ref.id` (a string), so
 * the test resolves the binding via the real `AgentProviderRef` token imported from @ever-zero/core.
 */

import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// --- Real @ever-zero/kernel discover + boot entrypoints ---
import { createKernel, discoverPlugins, type DiscoveredPlugin } from "@ever-zero/kernel";

// --- Real @ever-zero/core token the discovered plugin provides under ---
import { AgentProviderRef, type AgentProvider, type PlanNode } from "@ever-zero/core";

const HERE = dirname(fileURLToPath(import.meta.url));
/** A REAL on-disk project root with a `node_modules` holding the fixture plugin package. */
const FIXTURE_ROOT = join(HERE, "..", "fixtures", "discover-boot");

/** The greeting the fixture's provider renders — kept in sync with the fixture entry's `GREETING`. */
const GREETING = "Hello from the discovered greeter plugin.";

/** Read the `props.text` off the (possibly branded) Output's plan, structurally. */
function planTextOf(out: unknown): string {
  const plan = (out as { plan?: PlanNode }).plan ?? (out as { value?: { plan?: PlanNode } }).value?.plan;
  const props = (plan?.props ?? {}) as { text?: unknown };
  return typeof props.text === "string" ? props.text : "";
}

describe("E-F4 · kernel discover → boot over a real node_modules fixture", () => {
  it("DISCOVERS the on-disk plugin's manifest WITHOUT importing it (FR-011/012)", async () => {
    const discovered = await discoverPlugins({ root: FIXTURE_ROOT });

    // Exactly the fixture plugin was discovered, by its recognized `@ever-zero/plugin-*` name (FR-011).
    expect(discovered).toHaveLength(1);
    const greeter = discovered[0]!;
    expect(greeter.name).toBe("@ever-zero/plugin-greeter");

    // Its `ever` manifest was read as pure DATA (the provided token id), with the on-disk package dir
    // captured — and NO module has executed yet (discovery never imports the plugin, §73.2). `dir` is
    // read structurally: the built `@ever-zero/kernel` `.d.ts` this package consumes predates the field that
    // `discoverPlugins` populates at runtime (a types-vs-runtime drift in the kernel's dist), so we
    // narrow it locally rather than depend on the stale declaration.
    expect(greeter.manifest.provides).toEqual(["@ever-zero/core:agent-provider"]);
    const dir = (greeter as { dir?: unknown }).dir;
    expect(typeof dir).toBe("string");
    expect(dir as string).toContain("plugin-greeter");
    expect(typeof greeter.load).toBe("function"); // lazy loader — code runs only when the kernel loads it
  });

  it("BOOTS the discovered plugin: the DEFAULT importer dynamic-imports + unwraps its default export, then binds it (FR-008, §75.3)", async () => {
    // The real discover → boot seam: hand the discovered entries STRAIGHT to the kernel. The kernel's
    // default importer resolves the package.json `exports`, dynamic-imports the ESM module via a file
    // URL, and unwraps `mod.default` as the EverPlugin (no test-injected importPackage override).
    const discovered: DiscoveredPlugin[] = await discoverPlugins({ root: FIXTURE_ROOT });
    const kernel = createKernel({
      root: FIXTURE_ROOT,
      env: {},
      selection: { providers: {}, extensions: [] },
    });

    const resolved = await kernel.boot(discovered);

    // The plugin loaded + bound cleanly — nothing degraded (a load/import failure would degrade it and
    // leave `AgentProviderRef` unresolved, FR-017/008).
    expect(resolved.degraded).toEqual([]);

    // RESOLVE the discovered provider by the REAL @ever-zero/core token (resolution keys on `ref.id`).
    const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
    expect(typeof agent.generate).toBe("function");

    // Calling it yields the plugin's canned grounded plan — discovery + boot are genuinely joined: the
    // capability that answers came from a package found on disk and dynamic-imported by the kernel.
    const out = await agent.generate({ intent: { kind: "greet" } } as never);
    expect(planTextOf(out)).toBe(GREETING);
  });

  it("re-DISCOVERS idempotently (FR-013 runtime-install seam): a second scan returns the same plugin", async () => {
    // `discover()` is pure I/O over the live filesystem — a fresh install is picked up by simply
    // scanning again, with no core rebuild. Re-scanning the same tree yields the same single plugin.
    const a = await discoverPlugins({ root: FIXTURE_ROOT });
    const b = await discoverPlugins({ root: FIXTURE_ROOT });
    expect(a.map((d) => d.name)).toEqual(["@ever-zero/plugin-greeter"]);
    expect(b.map((d) => d.name)).toEqual(a.map((d) => d.name));
  });
});
