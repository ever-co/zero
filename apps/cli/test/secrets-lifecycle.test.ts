/**
 * `secrets.provider:` selection lifecycle through the CLI kernel-bridge (051, T031;
 * FR-001/FR-005/FR-014/FR-018, NFR-005).
 *
 * The HOST (the CLI) parses the reserved `secrets.provider` key out of the ever.yml `secrets:`
 * block and threads it onto the kernel's `providers.secrets` LAYER — exactly the `git: <provider>`
 * hand-off — while every OTHER `secrets:` entry stays the by-name reference map. Switching the
 * one selection line swaps the backend with NO core edit (NFR-005); no selection ⇒ no layer ⇒ the
 * env default binds (FR-001); a selected-but-missing backend hard-fails at boot with the typed
 * PROVIDER_UNRESOLVED (FR-018 — asserted at the kernel seam in
 * packages/kernel/test/secrets-missing-plugin.test.ts). Real temp repos; creds-free.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir } from "./fakes.js";
import { secretsProviderSelectionFromConfig, makeContext } from "../src/kernel-bridge.js";
import type { EverYml } from "../src/ever-yml.js";

describe("secretsProviderSelectionFromConfig — the reserved provider key (FR-005)", () => {
  it("reads secrets.provider; trims; every other shape is undefined (behavior-neutral, FR-001)", () => {
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "doppler" } } as EverYml)).toBe("doppler");
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "  ever  " } } as EverYml)).toBe("ever");
    // No block / non-object / no key / blank / non-string ⇒ undefined (no layer; env default).
    expect(secretsProviderSelectionFromConfig({} as EverYml)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: null } as never)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: [] } as never)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: "x" } as never)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: {} } as EverYml)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: "" } } as never)).toBeUndefined();
    expect(secretsProviderSelectionFromConfig({ secrets: { provider: 42 } } as never)).toBeUndefined();
    // The by-name reference entries are NOT selections.
    expect(
      secretsProviderSelectionFromConfig({ secrets: { DATABASE_URL: "@db-url" } } as never),
    ).toBeUndefined();
  });
});

describe("boot threading — no selection ⇒ today's env default (FR-001, byte-compatible)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a repo with a plain by-name secrets map boots; ResolvedRuntime.secrets = env-default", async () => {
    await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      // The top-level secrets: block is the NAME registry (identifier → identifier, Principle 9);
      // the @/secret:/env: HANDLE forms live in the environments env blocks (0 env).
      ["name: t", "secrets:", "  DATABASE_URL: DATABASE_URL", ""].join("\n"),
      "utf8",
    );
    const ctx = await makeContext({ cwd: dir, mode: "dev" });
    expect(ctx.resolved).not.toBeNull();
    // The 051 seam is present on every successful boot; with no plugin + no option it is the
    // byte-compatible env default (FR-001) — and the reference map stayed a reference map.
    expect(ctx.resolved!.secrets?.source).toBe("env-default");
    expect(ctx.resolved!.secrets?.selected).toBeUndefined();
  });

  it("the reserved provider key threads the kernel LAYER: a missing backend hard-fails boot (FR-018)", async () => {
    // A selection naming a MISSING backend must hard-fail the kernel boot (FR-018). makeContext
    // contains the boot failure (the CLI's graceful arm) — resolved stays null rather than a
    // silently-env-bound winner: proof the selection reached the kernel LAYER (not the ref map).
    await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      ["name: t", "secrets:", "  provider: doppler", "  DATABASE_URL: DATABASE_URL", ""].join("\n"),
      "utf8",
    );
    const ctx = await makeContext({ cwd: dir, mode: "dev" });
    // The plugin is not installed in this bare temp repo ⇒ the typed selection error fails boot
    // (never a silent env fallback) ⇒ makeContext degrades to the boot-less context.
    expect(ctx.resolved).toBeNull();
  });

  it("switching ONLY the selection line changes the outcome — no core edit (NFR-005)", async () => {
    await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
    const yml = (provider?: string) =>
      ["name: t", "secrets:", ...(provider ? [`  provider: ${provider}`] : []), "  DATABASE_URL: DATABASE_URL", ""].join("\n");
    // No selection → env default binds.
    await fs.writeFile(path.join(dir, "ever.yml"), yml(), "utf8");
    const noSel = await makeContext({ cwd: dir, mode: "dev" });
    expect(noSel.resolved!.secrets?.source).toBe("env-default");
    // Selection of a missing backend → hard fail. The ONLY change was the one ever.yml line.
    await fs.writeFile(path.join(dir, "ever.yml"), yml("doppler"), "utf8");
    const sel = await makeContext({ cwd: dir, mode: "dev" });
    expect(sel.resolved).toBeNull();
  });
});
