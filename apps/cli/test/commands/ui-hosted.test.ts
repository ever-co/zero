/**
 * Ever One parity R73/R101 — `0 ui` picks the hosted mode ONLY when Ever One runs it
 * (`EVER_UI_TOKEN` set): the bundled @ever-zero/deploy-ever supplies the token + the narrowing port; a weak
 * token fails loud (never an ungated dashboard); without the token the local dashboard is unchanged.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveEverOneUiHosting } from "../../src/commands/ui.js";

describe("resolveEverOneUiHosting", () => {
  it("is undefined (the local dashboard) without EVER_UI_TOKEN", async () => {
    expect(await resolveEverOneUiHosting({})).toBeUndefined();
  });

  it("returns Ever One's token + narrowing port when Ever One runs `0 ui`", async () => {
    const hosted = (await resolveEverOneUiHosting({ EVER_UI_TOKEN: "t".repeat(48), PORT: "3000" })) as {
      token: string;
      port?: number;
      authorizationPort: { authorize(r: unknown): unknown };
    };
    expect(hosted.token).toBe("t".repeat(48));
    expect(hosted.port).toBe(3000);
    expect(await hosted.authorizationPort.authorize({ url: "/", headers: {} })).toBeNull();
  }, 60_000);

  it("drops the token from the environment BEFORE anything else runs, and never reports an unserved dashboard as opened", async () => {
    const Ui = (await import("../../src/commands/ui.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
    const inst = new Ui([], {});
    const env: Record<string, string | undefined> = { EVER_UI_TOKEN: "t".repeat(48) };
    inst.uiEnv = env;
    const prior = process.env["EVER_UI_TOKEN"];
    // a repo with the plugin listed but no contributed verb (as when the dashboard failed to load)
    const dir = mkdtempSync(join(tmpdir(), "ever-ui-hosted-"));
    writeFileSync(join(dir, "ever.yml"), "plugins:\n  - '@ever-zero/plugin-ui'\n", "utf8");
    try {
      const res = (await (inst.oneShot as (c: unknown) => Promise<{ ok: boolean; output: Record<string, unknown> }>).call(inst, {
        cwd: dir,
        resolved: { registry: { contributions: () => [] } },
      })) as { ok: boolean; output: Record<string, unknown> };
      expect(res.ok).toBe(false);
      expect(res.output).toMatchObject({ error: "ui-hosted-unsupported" });
      expect(JSON.stringify(res.output)).not.toContain("t".repeat(48));
      expect(process.env["EVER_UI_TOKEN"]).toBe(prior); // an injected env never touches the real one
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("with the REAL environment, the token is gone from process.env before the lazy boot runs", async () => {
    const Ui = (await import("../../src/commands/ui.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
    const inst = new Ui([], {});
    const prior = process.env["EVER_UI_TOKEN"];
    process.env["EVER_UI_TOKEN"] = "t".repeat(48);
    let tokenAtBoot: string | undefined = "not called";
    inst.bootResolved = async () => {
      tokenAtBoot = process.env["EVER_UI_TOKEN"];
      return { registry: { contributions: () => [] } };
    };
    const dir = mkdtempSync(join(tmpdir(), "ever-ui-hosted-"));
    writeFileSync(join(dir, "ever.yml"), "plugins:\n  - '@ever-zero/plugin-ui'\n", "utf8");
    try {
      const res = (await (inst.oneShot as (c: unknown) => Promise<{ ok: boolean; output: Record<string, unknown> }>).call(inst, {
        cwd: dir,
        resolved: null,
      })) as { ok: boolean; output: Record<string, unknown> };
      expect(res.output).toMatchObject({ error: "ui-hosted-unsupported" });
      expect(tokenAtBoot).toBeUndefined(); // deleted BEFORE the boot
      expect(process.env["EVER_UI_TOKEN"]).toBeUndefined();
    } finally {
      if (prior === undefined) delete process.env["EVER_UI_TOKEN"];
      else process.env["EVER_UI_TOKEN"] = prior;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("a hosted serve failure (a busy PORT) is a typed result, not a crash", async () => {
    const Ui = (await import("../../src/commands/ui.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
    const inst = new Ui([], {});
    inst.uiEnv = { EVER_UI_TOKEN: "t".repeat(48), PORT: "3000" };
    const busy = Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" });
    const dir = mkdtempSync(join(tmpdir(), "ever-ui-hosted-"));
    writeFileSync(join(dir, "ever.yml"), "plugins:\n  - '@ever-zero/plugin-ui'\n", "utf8");
    try {
      const res = (await (inst.oneShot as (c: unknown) => Promise<{ ok: boolean; output: Record<string, unknown> }>).call(inst, {
        cwd: dir,
        resolved: {
          registry: {
            contributions: () => [{ name: "ui", run: async () => { throw busy; } }],
          },
        },
      })) as { ok: boolean; output: Record<string, unknown> };
      expect(res.ok).toBe(false);
      expect(res.output).toMatchObject({ error: "ui-hosted-serve-failed", code: "EADDRINUSE" });
      expect(JSON.stringify(res.output)).not.toContain("t".repeat(48));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("fails loud on a weak token", async () => {
    await expect(resolveEverOneUiHosting({ EVER_UI_TOKEN: "short" })).rejects.toThrow(/at least 32/);
  }, 60_000);
});
