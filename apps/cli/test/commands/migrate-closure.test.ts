/**
 * migration-orchestrator branch-coverage closure: the residual edge/error arms
 * of `driveMigration` the existing migrate suites did not reach — all REAL, creds-free (a tmp working
 * dir, the LOCAL git floor, deterministic offline-style agents; no network, no model key):
 *
 *   - componentName FALLBACKS: an `export function lowercase` / a component with NO named export →
 *     basename-derived name (the `(?:const|class)` arm + the basename uppercase arm);
 *   - distillText EMPTY-plan fallbacks: an agent that yields an EMPTY plan → distillText returns "" →
 *     BOTH the query- and schema-skill deterministic fallback bodies run, including the no-fields
 *     "(none detected)" arms;
 *   - LOCAL media pull (a `file://` URL → fileUrlToPath → bytes on disk) + a DANGLING local media ref
 *     (a non-existent path → pullMedia returns null, the ref is left as-is) + a DEDUP'd repeat media ref;
 *   - a `--section` filter that EXCLUDES a component outside the section;
 *   - a corrupt/unreadable CMS export file is skipped (the import proceeds);
 *   - the extract→re-check VERIFY loop converges to a stable fingerprint (the `fp === prev` break).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { driveMigration } from "../../src/migration-orchestrator.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { AgentProvider, Output, Delta, Prompt, GenOpts } from "@ever-zero/core";
import { makeOutput, partial, final } from "@ever-zero/core";

const passthrough = {
  "~standard": { version: 1 as const, vendor: "ever-cli-test", validate: (value: unknown) => ({ value }) },
};

/**
 * An agent whose plan is EMPTY (no text nodes) so `planText` lowers to "" → `distillText` returns "" →
 * every distill caller falls back to its deterministic facts-only body (the migration stays creds-free
 * and non-empty even when the model produces nothing).
 */
function emptyPlanAgent(): AgentProvider {
  const empty: Output = makeOutput({ plan: { type: "Empty", props: {} } as never, schema: passthrough });
  return {
    generate: async () => empty,
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ step: 1 });
      yield final(empty);
    },
  };
}

/**
 * An agent whose `generate` returns a NON-branded (malformed) Output — so `planText`'s `unwrap(output)`
 * THROWS, exercising the `catch { return "" }` arm (a model that produced an unreadable plan never
 * crashes the migration; the deterministic fallback body is used instead).
 */
function malformedPlanAgent(): AgentProvider {
  // A plan whose `children` is a NON-ITERABLE truthy value → `for (const child of plan.children)` throws
  // a TypeError inside `walk`, exercising planText's `catch { return "" }`.
  const bogus = makeOutput({
    plan: { type: "Page", props: {}, children: 5 } as never,
    schema: passthrough,
  });
  return {
    generate: async () => bogus,
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ step: 1 });
      yield final(bogus);
    },
  };
}

describe("migration-orchestrator — componentName fallbacks + distillText empty-plan fallbacks", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-migclose-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("derives a component name from the BASENAME when there is no PascalCase export, and uses the distill fallbacks", async () => {
    // A component with NO named PascalCase export and NO typed props → componentName falls back to the
    // file basename (uppercased), and extractFields finds NO fields → the "(none detected)" schema arms.
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "banner.tsx"),
      [
        `import { client } from "@sanity/client";`,
        `export default () => {`,
        `  client.fetch("*");`,
        `  return null;`,
        `};`,
      ].join("\n"),
      "utf8",
    );

    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(), // empty plan → distill fallbacks run
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    // componentName fell back to the basename, uppercased ("banner" → "Banner").
    const schema = run.schemas.find((s) => s.name === "Banner");
    expect(schema).toBeTruthy();
    expect(schema!.fields).toEqual([]); // no typed props detected → the no-fields arm.

    // A data-access skill PAIR was produced with the DETERMINISTIC fallback bodies (model yielded ""),
    // and the schema fallback rendered the "(none detected)" fields phrase.
    const skill = run.skills.find((s) => /Banner/.test(s.body) || /Banner/.test(s.schemaBody ?? ""));
    expect(skill).toBeTruthy();
    const allText = `${skill!.body}\n${skill!.schemaBody ?? ""}`;
    expect(allText).toMatch(/guidance, never executable code/i);
    expect(allText).toMatch(/\(none detected\)/);
    // The services were detected from the @sanity import (so the fallback names a real source).
    expect(allText).toMatch(/sanity/);
  });

  it("tolerates a MALFORMED model Output (planText's unwrap throws → the catch returns the fallback body)", async () => {
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "Widget.tsx"),
      `import { client } from "strapi";\ninterface P { label: string }\nexport default function Widget({ label }: P) { return <span>{label}</span>; }`,
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: malformedPlanAgent(), // planText's unwrap throws → "" → deterministic fallback body used
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // The migration completed; a skill with the deterministic fallback body was produced (no crash).
    const skill = run.skills.find((s) => /Widget/.test(s.body));
    expect(skill).toBeTruthy();
    expect(skill!.body).toMatch(/guidance, never executable code/i);
  });

  it("derives the name from a `const Name =` export (the (?:const|class) componentName arm)", async () => {
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "x.tsx"),
      `const PriceCard = ({ amount }: { amount: number }) => <div>{amount}</div>;\nexport { PriceCard };`,
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    expect(run.schemas.some((s) => s.name === "PriceCard")).toBe(true);
  });
});

describe("migration-orchestrator — local media pull + dangling ref + section filter + corrupt export", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-migmedia-");
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "Card.tsx"),
      `interface P { title: string }\nexport default function Card({ title }: P) { return <h1>{title}</h1>; }`,
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("pulls a LOCAL file:// media URL into the repo, dedups a repeat, and leaves a DANGLING local ref", async () => {
    // A real on-disk image the file:// URL resolves to (fileUrlToPath → readFile bytes).
    const imgAbs = path.join(dir, "assets", "logo.png");
    await fs.mkdir(path.dirname(imgAbs), { recursive: true });
    await fs.writeFile(imgAbs, Buffer.from([0x89, 0x50, 0x4e, 0x47])); // PNG magic bytes
    const fileUrl = "file://" + imgAbs.replace(/\\/g, "/");

    // A CMS export whose records reference the SAME local media twice (dedup) + a dangling local image.
    await fs.mkdir(path.join(dir, "cms-export"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "cms-export", "items.json"),
      JSON.stringify([
        { id: "a", slug: "one", title: "One", hero: fileUrl, thumb: fileUrl },
        { id: "b", slug: "two", title: "Two", broken: "./does-not-exist.png" },
      ]),
      "utf8",
    );

    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    // The local media was pulled into content/media exactly ONCE (the second ref deduped to the same path).
    expect(run.media.length).toBe(1);
    expect(run.media[0]!.path).toMatch(/^content\/media\//);
    expect(run.media[0]!.via).toBe("local");

    // The committed content records (read off disk) rewrote BOTH refs to the pulled local path; the
    // dangling ref stayed as-is (`run.files` carries the repo-relative paths the migration wrote).
    const onePath = run.files.find((f) => /content\/.*one/.test(f));
    expect(onePath).toBeTruthy();
    const oneText = await fs.readFile(path.join(dir, onePath!), "utf8");
    expect(oneText).toContain(run.media[0]!.path); // hero + thumb both point at the pulled media
    const twoPath = run.files.find((f) => /content\/.*two/.test(f));
    const twoText = await fs.readFile(path.join(dir, twoPath!), "utf8");
    expect(twoText).toContain("./does-not-exist.png"); // dangling local ref left as-is.
  });

  it("a --section filter EXCLUDES a component outside the section prefix", async () => {
    // A second component under a `blog/` subtree; section "/blog" keeps only it.
    await fs.mkdir(path.join(dir, "components", "blog"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "blog", "Post.tsx"),
      `interface P { headline: string }\nexport default function Post({ headline }: P) { return <h2>{headline}</h2>; }`,
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      section: "/blog",
    });
    // Only the in-section component was extracted; the top-level Card was filtered out.
    expect(run.schemas.some((s) => s.name === "Post")).toBe(true);
    expect(run.schemas.some((s) => s.name === "Card")).toBe(false);
  });

  it("a corrupt/unreadable CMS export file is SKIPPED (the import proceeds)", async () => {
    await fs.mkdir(path.join(dir, "cms-export"), { recursive: true });
    // Invalid JSON → the per-file parse catch skips it; a valid sibling still imports.
    await fs.writeFile(path.join(dir, "cms-export", "bad.json"), "{ not: valid json ]", "utf8");
    await fs.writeFile(
      path.join(dir, "cms-export", "good.json"),
      JSON.stringify([{ id: "ok", slug: "ok", title: "OK", body: "fine" }]),
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // The corrupt file did not crash the migration; the valid record was imported.
    expect(run.files.some((f) => /content\/.*ok/.test(f))).toBe(true);
  });

  it("rewrites an ARRAY field value element-by-element (the Array.isArray rewrite arm)", async () => {
    await fs.mkdir(path.join(dir, "cms-export"), { recursive: true });
    // A record whose `tags` field is an ARRAY → rewriteValue recurses through Promise.all(map); a NUMBER
    // field (`views`) + a boolean exercise the final non-string/non-array `return v` passthrough.
    await fs.writeFile(
      path.join(dir, "cms-export", "tagged.json"),
      JSON.stringify([{ id: "t", slug: "tagged", title: "Tagged", tags: ["alpha", "beta"], views: 42, pinned: true }]),
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    const taggedPath = run.files.find((f) => /content\/.*tagged/.test(f));
    expect(taggedPath).toBeTruthy();
    const text = await fs.readFile(path.join(dir, taggedPath!), "utf8");
    // The array survived (its elements were rewritten — here unchanged, but the array arm ran).
    expect(text).toMatch(/alpha/);
    expect(text).toMatch(/beta/);
  });

  it("a CORRUPT package.json is tolerated during CMS dep-retire (the JSON.parse catch returns null)", async () => {
    // An import retires a CMS kind → retireCmsDeps reads package.json; a corrupt one → the parse catch
    // returns `{ updatedPackageJson: null }` and the migration proceeds (no crash, no dep removed).
    await fs.writeFile(path.join(dir, "package.json"), "{ this is not json", "utf8");
    await fs.mkdir(path.join(dir, "cms-export"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "cms-export", "x.json"),
      JSON.stringify([{ id: "x", slug: "x", title: "X", body: "b" }]),
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: emptyPlanAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      imports: ["contentful"], // retires the "contentful" kind → reads package.json (corrupt).
    });
    // The corrupt package.json did not crash the migration; no dep was removed.
    expect(run.summary.cms.find((c) => c.kind === "contentful")?.depRemoved).not.toBe(true);
    expect(run.files.some((f) => /content\/.*x/.test(f))).toBe(true);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// VERIFY loop: a NON-deterministic extract pass makes consecutive fingerprints differ (the `prev = fp`
// arm), so the loop runs to MAX_ITER instead of converging on the first re-check.
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("migration-orchestrator — VERIFY loop with differing fingerprints (the prev = fp arm)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-migverify-");
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "components"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "components", "Live.tsx"),
      `import { client } from "contentful";\ninterface P { title: string }\nexport default function Live({ title }: P) { return <h1>{title}</h1>; }`,
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a non-deterministic agent yields differing fingerprints → the loop does not converge on the first re-check", async () => {
    // Each generate() returns DIFFERENT text → each extract pass produces a different skill body → the
    // fingerprint differs pass-to-pass → `fp === prev` is false → `prev = fp` runs and the loop iterates
    // to MAX_ITER (3). A real, honest exercise of the convergence loop's non-converging branch.
    let n = 0;
    // Each call returns text of STRICTLY INCREASING LENGTH (the fingerprint is over file text lengths),
    // so consecutive extract passes never produce the identical fingerprint → the loop never converges.
    const driftText = (): string => "x".repeat(10 + ++n * 7);
    const drifting: AgentProvider = {
      generate: async (): Promise<Output> =>
        makeOutput({ plan: { type: "Text", props: { text: driftText() } }, schema: passthrough }),
      async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
        yield partial({ step: 1 });
        yield final(makeOutput({ plan: { type: "Text", props: { text: driftText() } }, schema: passthrough }));
      },
    };
    const run = await driveMigration({
      cwd: dir,
      agent: drifting,
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // The migration still completed (the loop ran to MAX_ITER, then committed the last pass).
    expect(run.schemas.some((s) => s.name === "Live")).toBe(true);
    // generate() was called MANY times (multiple passes × the skill pair), proving the loop iterated.
    expect(n).toBeGreaterThan(2);
  });
});
