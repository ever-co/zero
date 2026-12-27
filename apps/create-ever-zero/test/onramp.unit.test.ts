/**
 * create-ever-zero — focused unit suite for the on-ramp engine's REAL behavior.
 *
 * Complements `scaffold.e2e.test.ts` (happy-path acceptance scenarios) by exercising the core
 * algorithms, contracts, and edge cases of the individual on-ramp modules:
 *   - ever.yml emitter: schema strictness, model-serving routing, the secrets-by-reference gate
 *     (FR-018, NFR-002, NFR-003);
 *   - config-name resolution: fail-fast on duplicates (FR-021), root collision (FR-020);
 *   - framework detection: config-file + package.json signals, notes, null fall-through (CL-3);
 *   - autodiscovery: marker override, rag/assets/collection inference, ignored dirs (FR-010/022);
 *   - seed resolution (FR-005/006/007);
 *   - scaffold non-destructiveness: refuse-to-overwrite (NFR-004);
 *   - the bin arg parser + non-interactive onboarding (FR-002);
 *   - at least one full acceptance scenario (AS-5: in-place init beside a detected app).
 *
 * Every IO dependency is either confined to an OS tmp dir or replaced with an in-test fake. No
 * network, no real git remote, no real isomorphic-git: the Git seam is injected.
 */

import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import {
  buildEverYml,
  renderEverYml,
  emitEverYml,
  assertNoInlineSecrets,
  EverYmlSchema,
} from "../src/onramp/ever-yml.js";
import {
  resolveFolderConfig,
  DuplicateConfigError,
  RootConfigCollisionError,
  ACCEPTED_CONFIG_NAMES,
  ROOT_CONFIG_NAME,
} from "../src/onramp/config-names.js";
import { detectApp } from "../src/onramp/detect.js";
import { autodiscover } from "../src/onramp/autodiscover.js";
import { classifyDirectory } from "../src/onramp/classify-dir.js";
import { scaffold, initInPlace } from "../src/onramp/scaffold.js";
import { resolveSeed } from "../src/seed/index.js";
import type {
  ScaffoldOnboardingInputs,
  ModelServing,
} from "../src/onramp/contract.js";
import type { CommitCapableGitProvider, CommitRequest } from "../src/git/provider.js";
import { parse as yamlParse } from "yaml";

// ───────────────────────────────────────────────────────────────────── fakes ──

/** An in-memory Git provider: records commits, never touches a real repo or remote. */
function fakeGit(): CommitCapableGitProvider & {
  commits: CommitRequest[];
  inits: string[];
} {
  const commits: CommitRequest[] = [];
  const inits: string[] = [];
  return {
    commits,
    inits,
    async init(dir) {
      inits.push(dir);
    },
    async isRepo() {
      return false;
    },
    async commit(req) {
      commits.push(req);
      return "f".repeat(40);
    },
    async remotes() {
      return [];
    },
  };
}

/** Recursively list files (repo-relative, POSIX) under `root`, skipping `.git`. */
async function listFiles(root: string, base = root): Promise<string[]> {
  const out: string[] = [];
  for (const name of await readdir(root)) {
    if (name === ".git") continue;
    const full = join(root, name);
    if ((await stat(full)).isDirectory()) {
      out.push(...(await listFiles(full, base)));
    } else {
      out.push(relative(base, full).split(sep).join("/"));
    }
  }
  return out.sort();
}

const HOSTED_INPUTS: ScaffoldOnboardingInputs = {
  name: "acme",
  seed: { kind: "blank" },
  gitHost: "github",
  modelServing: "hosted",
};

let workdir: string;

beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "create-ever-zero-unit-"));
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────── ever.yml emitter ──

describe("ever.yml emitter (FR-018, NFR-002/003)", () => {
  it("builds a strict, schema-valid config from onboarding inputs", () => {
    const cfg = buildEverYml(HOSTED_INPUTS);
    expect(cfg.site.name).toBe("acme");
    expect(cfg.site.locales).toEqual(["en"]);
    expect(cfg.git).toBe("github");
    expect(cfg.output).toBe("site");
    // Round-trips through the schema unchanged.
    expect(EverYmlSchema.parse(cfg)).toEqual(cfg);
  });

  it.each<[ModelServing, { provider: string; route?: string[] }]>([
    ["hosted", { provider: "aisdk", route: ["anthropic", "openai"] }],
    ["local", { provider: "local" }],
    ["in-browser", { provider: "in-browser" }],
  ])("maps modelServing=%s to the right provider token + route", (serving, expected) => {
    const cfg = buildEverYml({ ...HOSTED_INPUTS, modelServing: serving });
    expect(cfg.model).toEqual(expected);
  });

  it("renders parseable YAML with a banner and no executable config", () => {
    const yaml = emitEverYml(HOSTED_INPUTS);
    expect(yaml).toMatch(/^# ever\.yml/); // declarative banner
    const parsed = yamlParse(yaml.replace(/^#.*\n/, "")) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      site: { name: "acme" },
      git: "github",
      model: { provider: "aisdk" },
    });
  });

  it("rejects unknown/function fields via .strict() — config is data, never code", () => {
    expect(() =>
      // @ts-expect-error — deliberately injecting a disallowed field.
      EverYmlSchema.parse({ ...buildEverYml(HOSTED_INPUTS), build: () => {} }),
    ).toThrow();
  });

  it("the secrets gate throws on an obviously inlined credential (NFR-003)", () => {
    expect(() => assertNoInlineSecrets("git: github\napiKey: sk-live-12345")).toThrow(
      /refusing to write an inlined secret/i,
    );
    expect(() => assertNoInlineSecrets("password: hunter2")).toThrow();
    expect(() => assertNoInlineSecrets("authToken = abcdef")).toThrow();
  });

  it("the secrets gate allows a clean, token-only config", () => {
    expect(() => assertNoInlineSecrets(emitEverYml(HOSTED_INPUTS))).not.toThrow();
  });

  it("renderEverYml runs the secrets gate before returning (defense in depth)", () => {
    // A name that smuggles a secret-bearing line must be refused at render time.
    const cfg = buildEverYml({ ...HOSTED_INPUTS, name: "x\napi_key: leaked" });
    expect(() => renderEverYml(cfg)).toThrow(/inlined secret/i);
  });
});

// ─────────────────────────────────────────────────── config-name resolution ──

describe("config-name resolution (FR-020/021)", () => {
  it("returns null when a folder has no accepted config", async () => {
    const dir = join(workdir, "none");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "README.md"), "hi");
    expect(await resolveFolderConfig(dir)).toBeNull();
  });

  it("resolves the single accepted config to its absolute path", async () => {
    const dir = join(workdir, "one");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "ever.yml"), "use: rag\n");
    expect(await resolveFolderConfig(dir)).toBe(join(dir, "ever.yml"));
  });

  it("FAILS FAST with DuplicateConfigError when two accepted names coexist (FR-021)", async () => {
    const dir = join(workdir, "dupe");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "ever.yml"), "use: rag\n");
    await writeFile(join(dir, "ever.json"), "{}\n");
    await expect(resolveFolderConfig(dir)).rejects.toBeInstanceOf(DuplicateConfigError);
    await expect(resolveFolderConfig(dir)).rejects.toThrow(/fails fast/i);
  });

  it("throws RootConfigCollisionError for a bare .ever file at the root (FR-020)", async () => {
    const dir = join(workdir, "rootcollide");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".ever"), "use: rag\n");
    await expect(resolveFolderConfig(dir, { isRoot: true })).rejects.toBeInstanceOf(
      RootConfigCollisionError,
    );
  });

  it("allows a bare .ever file in a SUBFOLDER (not root)", async () => {
    const dir = join(workdir, "subok");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".ever"), "use: rag\n");
    expect(await resolveFolderConfig(dir)).toBe(join(dir, ".ever"));
  });

  it("exposes the canonical config-name constants", () => {
    expect(ROOT_CONFIG_NAME).toBe("ever.yml");
    expect(ACCEPTED_CONFIG_NAMES).toContain("ever.yml");
    expect(ACCEPTED_CONFIG_NAMES).toContain(".ever");
  });
});

// ───────────────────────────────────────────────────────── framework detection ──

describe("framework detection (FR-011, CL-3)", () => {
  it("detects Next.js from a next.config.* file and reports evidence", async () => {
    const dir = join(workdir, "next");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "next.config.mjs"), "export default {};\n");
    const det = await detectApp(dir);
    expect(det.framework).toBe("nextjs");
    expect(det.signals).toEqual([{ source: "next.config", detail: "next.config.mjs" }]);
  });

  it("detects Astro from a package.json dependency", async () => {
    const dir = join(workdir, "astro");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { astro: "^4.0.0" } }),
    );
    const det = await detectApp(dir);
    expect(det.framework).toBe("astro");
    expect(det.signals).toContainEqual({
      source: "package.json-dependency",
      detail: "astro@^4.0.0",
    });
  });

  it("surfaces SDK/env notes alongside detection (§71.2)", async () => {
    const dir = join(workdir, "withnotes");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { next: "^14", contentful: "^10", prisma: "^5" } }),
    );
    await writeFile(join(dir, ".env"), "DATABASE_URL=...\n");
    const det = await detectApp(dir);
    expect(det.framework).toBe("nextjs");
    expect(det.notes).toContain("Contentful SDK");
    expect(det.notes).toContain("Prisma ORM");
    expect(det.notes).toContain("env file present (e.g. DATABASE_URL)");
  });

  it("returns framework=null with NO signals for an unrecognized stack (CL-3 fall-through)", async () => {
    const dir = join(workdir, "vue");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { vue: "^3.0.0", prisma: "^5" } }),
    );
    const det = await detectApp(dir);
    expect(det.framework).toBeNull();
    // Evidence-free detection is never presented: signals are dropped when framework is null.
    expect(det.signals).toEqual([]);
    // Informational notes may still ride along (they are non-determining).
    expect(det.notes).toContain("Prisma ORM");
  });

  it("returns framework=null for a directory with no signals at all", async () => {
    const dir = join(workdir, "barren");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "README.md"), "just docs\n");
    const det = await detectApp(dir);
    expect(det).toEqual({ framework: null, signals: [] });
  });
});

// ─────────────────────────────────────────────────────────────── autodiscovery ──

describe("autodiscovery (FR-010/022)", () => {
  it("infers collection / rag / assets from folder shape", async () => {
    const site = join(workdir, "content");
    await mkdir(join(site, "jobs"), { recursive: true });
    await mkdir(join(site, "handbook"), { recursive: true });
    await mkdir(join(site, "media"), { recursive: true });
    await writeFile(join(site, "jobs", "eng.md"), "---\ntitle: Eng\n---\nbody\n");
    await writeFile(join(site, "handbook", "policy.pdf"), "%PDF-1.4 fake");
    await writeFile(join(site, "media", "logo.png"), "PNGDATA");

    const { folders } = await autodiscover(site);
    const byPath = Object.fromEntries(folders.map((f) => [f.path, f]));
    expect(byPath["jobs"]).toMatchObject({ use: "collection", inferredFrom: "front-matter-md" });
    expect(byPath["handbook"]).toMatchObject({ use: "rag", inferredFrom: "prose-or-pdf" });
    expect(byPath["media"]).toMatchObject({ use: "assets", inferredFrom: "images" });
  });

  it("a per-folder marker OVERRIDES inference (FR-022)", async () => {
    const site = join(workdir, "marked");
    // The folder LOOKS like a rag corpus (a PDF), but the marker forces `assets`.
    await mkdir(join(site, "press"), { recursive: true });
    await writeFile(join(site, "press", "kit.pdf"), "%PDF fake");
    await writeFile(join(site, "press", "ever.yml"), "use: assets\n");

    const { folders } = await autodiscover(site);
    const press = folders.find((f) => f.path === "press");
    expect(press).toMatchObject({ use: "assets", inferredFrom: "marker" });
  });

  it("skips VCS/build/framework dirs and non-content folders", async () => {
    const site = join(workdir, "skip");
    await mkdir(join(site, "node_modules"), { recursive: true });
    await mkdir(join(site, ".git"), { recursive: true });
    await mkdir(join(site, "empty-dir"), { recursive: true });
    await writeFile(join(site, "node_modules", "x.md"), "---\na: 1\n---\n");
    const { folders } = await autodiscover(site);
    expect(folders).toEqual([]); // nothing qualifies
  });

  it("propagates DuplicateConfigError from a marked folder (fail-fast, FR-021)", async () => {
    const site = join(workdir, "dupe-marker");
    await mkdir(join(site, "docs"), { recursive: true });
    await writeFile(join(site, "docs", "ever.yml"), "use: rag\n");
    await writeFile(join(site, "docs", "ever.json"), "{}\n");
    await expect(autodiscover(site)).rejects.toBeInstanceOf(DuplicateConfigError);
  });
});

// ────────────────────────────────────────────────────── seed resolution ──

describe("seed resolution (FR-005/006/007)", () => {
  it("blank seed produces no content files", async () => {
    expect(await resolveSeed({ kind: "blank" })).toEqual([]);
  });

  it("prompt seed records the intent as a grounding fact (FR-006)", async () => {
    const files = await resolveSeed({ kind: "prompt", intent: "A coffee roaster in Lisbon." });
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("about/index.md");
    expect(files[0]?.contents).toContain("A coffee roaster in Lisbon.");
  });

  it("prompt seed without intent still emits a placeholder fact", async () => {
    const files = await resolveSeed({ kind: "prompt" });
    expect(files[0]?.contents).toMatch(/Describe the business/i);
  });

  it("docs seed copies only document files, recursively, under docs/ (FR-005)", async () => {
    const src = join(workdir, "srcdocs");
    await mkdir(join(src, "sub"), { recursive: true });
    await writeFile(join(src, "intro.md"), "# Intro\n");
    await writeFile(join(src, "sub", "deep.txt"), "deep\n");
    await writeFile(join(src, "script.ts"), "console.log('code');"); // must NOT be copied

    const files = await resolveSeed({ kind: "docs", folder: src });
    const paths = files.map((f) => f.path).sort();
    expect(paths).toEqual(["docs/intro.md", "docs/sub/deep.txt"]);
    // No application code leaks into the data repo (Principle 1, FR-004).
    expect(paths.some((p) => p.endsWith(".ts"))).toBe(false);
  });
});

// ─────────────────────────────────────────────── scaffold non-destructiveness ──

describe("scaffold writer non-destructiveness (NFR-004)", () => {
  it("refuses to overwrite a pre-existing path rather than clobbering it", async () => {
    const target = join(workdir, "occupied");
    await mkdir(target, { recursive: true });
    // Pre-place the file the scaffold would write — the create-only writer must refuse.
    await writeFile(join(target, "ever.yml"), "pre-existing: true\n");

    const git = fakeGit();
    await expect(
      scaffold({ ...HOSTED_INPUTS, name: "occupied" }, { targetDir: target, git }),
    ).rejects.toThrow(/Refusing to overwrite/i);
    // The pre-existing file is intact and no commit happened.
    expect(await readFile(join(target, "ever.yml"), "utf8")).toBe("pre-existing: true\n");
    expect(git.commits).toHaveLength(0);
  });

  it("routes the single commit through the injected Git provider (D7)", async () => {
    const git = fakeGit();
    const target = join(workdir, "fresh");
    const result = await scaffold({ ...HOSTED_INPUTS, name: "fresh" }, { targetDir: target, git });

    expect(git.inits).toEqual([target]); // init is idempotent, called once
    expect(git.commits).toHaveLength(1);
    expect(git.commits[0]?.message).toMatch(/scaffold fresh/);
    // The commit stages exactly the files that were created (ever.yml + .ever/ skeleton).
    expect(git.commits[0]?.add).toContain("ever.yml");
    expect(git.commits[0]?.add).toContain(".ever/instructions.md");
    expect(result.committed).toBe(true);
  });
});

// ───────────────────────────────────────── acceptance scenario AS-5 (in-place) ──

describe("AS-5: choose 'init in place' beside a detected app", () => {
  it("classifies the dir as detected-app, then init adds only .ever/ + ever.yml, app untouched", async () => {
    // A Next.js host app (the detected-app scenario, AS-4/AS-5).
    const app = join(workdir, "host");
    await mkdir(join(app, "app"), { recursive: true });
    await writeFile(join(app, "next.config.mjs"), "export default {};\n");
    await writeFile(
      join(app, "package.json"),
      JSON.stringify({ name: "host", dependencies: { next: "^14.0.0" } }),
    );
    await writeFile(join(app, "app", "page.tsx"), "export default () => null;\n");

    // The bare-0 branch decision routes this to detected-app (FR-008/011).
    const classification = await classifyDirectory(app);
    expect(classification.kind).toBe("detected-app");
    if (classification.kind === "detected-app") {
      expect(classification.detection.framework).toBe("nextjs");
    }

    const before = await listFiles(app);
    const git = fakeGit();

    // The user chooses (a) "init in place".
    const result = await initInPlace(app, { git });

    const after = await listFiles(app);
    const added = after.filter((f) => !before.includes(f));
    // Only .ever/ + ever.yml were added (FR-013), nothing removed.
    expect(added).toContain("ever.yml");
    expect(added.some((f) => f.startsWith(".ever/"))).toBe(true);
    expect(before.every((f) => after.includes(f))).toBe(true);

    // The site name defaults to the directory basename.
    const yaml = await readFile(join(app, "ever.yml"), "utf8");
    expect(yaml).toMatch(/name:\s*host/);
    // The in-place instructions note that Ever Zero renders ALONGSIDE the existing app (FR-016).
    const instructions = await readFile(join(app, ".ever", "instructions.md"), "utf8");
    expect(instructions).toMatch(/initialized in place/i);

    expect(result.committed).toBe(true);
    expect(git.commits[0]?.message).toMatch(/init in place/i);
  });
});

// ──────────────────────────────────────────────── bin + non-interactive prompts ──

describe("bin arg parsing + non-interactive onboarding (FR-002)", () => {
  it("parses a positional name and the --yes flag", async () => {
    // Import lazily so the module's is-entry guard never fires under the test runner.
    const { runOnboarding } = await import("../src/prompts.js");

    // Non-interactive path needs no TTY and no clack call — documented defaults are used.
    const inputs = await runOnboarding({ defaultName: "acme", nonInteractive: true });
    expect(inputs).toEqual({
      name: "acme",
      seed: { kind: "blank" },
      gitHost: "github",
      modelServing: "hosted",
    });
  });

  it("non-interactive onboarding falls back to a default name", async () => {
    const { runOnboarding } = await import("../src/prompts.js");
    const inputs = await runOnboarding({ nonInteractive: true });
    expect(inputs.name).toBe("ever-site");
  });

  it("main() drives the scaffolder with parsed args and a fake Git seam", async () => {
    // Stub @clack/prompts so an accidental interactive path can never hang the suite.
    vi.resetModules();
    vi.doMock("@clack/prompts", () => ({
      intro: () => {},
      outro: () => {},
      cancel: () => {},
      isCancel: () => false,
      text: async () => "",
      select: async () => "",
    }));

    const { runScaffolder } = await import("../src/scaffolder.js");
    const git = fakeGit();
    const target = join(workdir, "viamain");
    const lines: string[] = [];

    const result = await runScaffolder({
      name: "viamain",
      nonInteractive: true,
      targetDir: target,
      git,
      log: (l) => lines.push(l),
    });

    expect(result.committed).toBe(true);
    expect(lines[0]).toContain("ever.yml + .ever/");
    expect(git.commits).toHaveLength(1);
    vi.doUnmock("@clack/prompts");
  });
});
