/**
 * @ever-zero/plugin-opengap — T017 agent.yaml -> DeclarativeSelection bridge (045, FR-015; P1, P9).
 *
 * Offline-deterministic. Selection-relevant `agent.yaml` fields (model preferred/fallback, runtime
 * constraints) are bridged into a host `DeclarativeSelection` FRAGMENT (the kernel never opens
 * `agent.yaml`). Secrets are referenced BY NAME only — never inlined or echoed. The manifest is read
 * as facts and never transcribed to an ever.yml on disk.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { readManifest, bridgeSelection } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T017 — agent.yaml bridged into selection; secrets by name only (FR-015)", () => {
  it("parses agent.yaml as facts (shape-validated manifest)", async () => {
    const manifest = await readManifest(fx("full"));
    expect(manifest).toBeDefined();
    expect(manifest?.name).toBe("full-agent");
    expect(manifest?.model?.preferred).toBe("anthropic/claude-sonnet-4-6");
  });

  it("bridges model preferred/fallback + constraints into a DeclarativeSelection fragment", async () => {
    const manifest = await readManifest(fx("full"));
    const fragment = bridgeSelection(manifest!);
    expect(fragment.model?.preferred).toBe("anthropic/claude-sonnet-4-6");
    expect(fragment.model?.fallback).toEqual(["openai/gpt-4o"]);
    expect(fragment.model?.constraints?.temperature).toBe(0.2);
    expect(fragment.runtime?.max_turns).toBe(24);
  });

  it("never inlines a secret value — secrets are referenced BY NAME only (P9)", async () => {
    const manifest = await readManifest(fx("full"));
    const fragment = bridgeSelection(manifest!);
    // the fragment carries secret NAMES (if any), never values; full/ declares none.
    expect(fragment.secrets ?? {}).toEqual({});
    // and the serialized fragment contains no obvious secret-value leakage.
    const serialized = JSON.stringify(fragment);
    expect(serialized).not.toMatch(/sk-[a-z0-9]/i);
  });

  it("returns undefined manifest for a non-OpenGap root", async () => {
    expect(await readManifest(fixturesDir)).toBeUndefined();
  });
});
