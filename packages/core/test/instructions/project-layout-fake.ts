/**
 * Shared test helpers for the instruction-layer suite (041-agent-instructions; native, generic
 * phrasing — no product names).
 * @ever-zero/core · packages/core/test/instructions/project-layout-fake.ts
 *
 * The instruction layer (recognize / parse / precedence / assemble) is the seam UNDER BUILD; we do
 * NOT mock it. What we DO supply is a scripted, OFFLINE, deterministic view of the seams it CONSUMES:
 *
 *   1. `fakeProjectLayout(seed)` — an in-memory, read-only {@link ProjectLayout} (the already-landed
 *      036 `ProjectLayoutRef` view) seeded from a `concept -> bindings` map. Mirrors the role
 *      `test/layout/fs-reader-fake.ts` plays for 036: a scripted fake of a CONSUMED seam, not a mock
 *      of the seam under build (research Decision: IO-free core + injected layout view).
 *
 *   2. `loadBodyFromFile(name)` / `loadBodyFromMap(map)` — `loadBody(): Promise<string>` closures
 *      that read a vendored fixture under `packages/core/test/instructions/fixtures/<name>` (real
 *      `node:fs` read of a committed file) or return in-memory text. The instruction layer treats the
 *      returned body as DATA — never executed (Principle 5).
 *
 *   3. `fixtureFile(role, name, opts?)` — assemble an {@link InstructionFile} over a fixture body.
 *
 * PURE / offline / creds-free: no network, no live model, no secrets — only `node:fs` reads of the
 * committed fixtures under `packages/core/test/instructions/fixtures/`.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  Concept,
  LayoutBinding,
  ProjectLayout,
} from "../../src/onramp/layout/index.js";
import type {
  InstructionFile,
  InstructionRole,
  InstructionScope,
} from "../../src/instructions/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Absolute path to a committed fixture under `packages/core/test/instructions/fixtures/<name>`. */
export function fixturePath(name: string): string {
  return join(HERE, "fixtures", name);
}

/** Synchronously read a committed fixture's raw text (offline, deterministic). */
export function readFixture(name: string): string {
  return readFileSync(fixturePath(name), "utf8");
}

/** A `loadBody()` closure that reads a committed fixture file lazily (real `node:fs` read). */
export function loadBodyFromFile(name: string): () => Promise<string> {
  return async () => readFixture(name);
}

/** A `loadBody()` closure that returns scripted in-memory text lazily (no fs). */
export function loadBodyFromText(text: string): () => Promise<string> {
  return async () => text;
}

/** Options for {@link fixtureFile} — override the resolved path/alias/scope/loader. */
export interface FixtureFileOpts {
  readonly path?: string;
  readonly alias?: string;
  readonly scope?: InstructionScope;
  /** Provide explicit text instead of reading the fixture file (e.g. the whitespace-only case). */
  readonly body?: string;
}

/**
 * Build one {@link InstructionFile} over a committed fixture (or scripted `body`). The `loadBody`
 * closure is lazy; the body is read only when assembly asks for it.
 */
export function fixtureFile(
  role: InstructionRole,
  name: string,
  opts: FixtureFileOpts = {},
): InstructionFile {
  return {
    role,
    path: opts.path ?? name,
    alias: opts.alias ?? name,
    scope: opts.scope ?? "root",
    loadBody: opts.body === undefined ? loadBodyFromFile(name) : loadBodyFromText(opts.body),
  };
}

/** Build one 036 {@link LayoutBinding} for a concept at the given repo-root-relative paths. */
export function fakeBinding(
  concept: Concept,
  paths: readonly string[],
  opts: Partial<Pick<LayoutBinding, "root" | "convention" | "source" | "reason">> = {},
): LayoutBinding {
  return {
    concept,
    root: opts.root ?? "/repo",
    convention: opts.convention ?? "ever",
    paths,
    source: opts.source ?? "dotever",
    reason: opts.reason ?? `scripted fake binding for ${concept}`,
  };
}

/**
 * An in-memory, read-only {@link ProjectLayout} seeded from a `concept -> bindings` map. `locate`
 * returns ALL bindings for a concept; `resolve` returns the first (precedence pre-applied by the
 * seed). Unseeded concepts return `[]` / `undefined`. Read-only by construction — there is no mutator.
 */
export function fakeProjectLayout(
  seed: Partial<Record<Concept, readonly LayoutBinding[]>>,
  opts: { readonly root?: string; readonly detected?: readonly LayoutBinding["convention"][] } = {},
): ProjectLayout {
  const root = opts.root ?? "/repo";
  const detected = opts.detected ?? ["ever"];
  return Object.freeze({
    root,
    detected,
    locate(concept: Concept): readonly LayoutBinding[] {
      return seed[concept] ?? [];
    },
    resolve(concept: Concept): LayoutBinding | undefined {
      return (seed[concept] ?? [])[0];
    },
  });
}
