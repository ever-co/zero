/**
 * @ever-zero/plugin-ui — REAL fs tests for the workspace layer (resolve-workspace / read-registry /
 * create-project). Each test builds an ACTUAL ever-workspace under an OS temp dir and drives the
 * resolvers/readers/writers, asserting the typed model + the distinct error classes. Creds-free —
 * pure node:fs, no network, no model.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  resolveWorkspace,
  resolveWorkspacePath,
  tryResolveWorkspace,
  WorkspaceResolutionError,
} from "../src/workspace/resolve-workspace.js";
import { readRegistry, listProjectFiles } from "../src/workspace/read-registry.js";
import {
  createProject,
  buildProjectEntry,
  projectEntryPath,
  DuplicateProjectError,
} from "../src/workspace/create-project.js";

const made: string[] = [];
afterEach(() => {
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true });
});

/** Build a minimal valid ever-workspace on disk; returns its root. */
function makeWorkspace(opts: { team?: boolean; projects?: Record<string, string>; state?: Record<string, string> } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "ever-ws-"));
  made.push(root);
  writeFileSync(join(root, "ever.yml"), "team: acme\n", "utf8");
  mkdirSync(join(root, "projects"), { recursive: true });
  if (opts.team !== false) writeFileSync(join(root, "team.yml"), "members:\n  - handle: ada\n    role: owner\n", "utf8");
  for (const [name, body] of Object.entries(opts.projects ?? {})) {
    writeFileSync(join(root, "projects", name), body, "utf8");
  }
  if (opts.state) {
    mkdirSync(join(root, ".ever"), { recursive: true });
    for (const [name, body] of Object.entries(opts.state)) writeFileSync(join(root, ".ever", name), body, "utf8");
  }
  return root;
}

describe("resolveWorkspace + resolveWorkspacePath", () => {
  it("resolves a valid workspace to its config/projects/state paths", () => {
    const root = makeWorkspace();
    const r = resolveWorkspace(root);
    expect(r.root).toBe(root);
    expect(r.configPath).toBe(join(root, "ever.yml"));
    expect(r.projectsDir).toBe(join(root, "projects"));
    expect(r.stateDir).toBe(join(root, ".ever"));
  });

  it("defaults the path to cwd when no input is given (resolveWorkspacePath)", () => {
    const root = makeWorkspace();
    expect(resolveWorkspacePath(undefined, root)).toBe(root);
    expect(resolveWorkspacePath("sub", root)).toBe(join(root, "sub"));
  });

  it("throws not-found for a missing path", () => {
    const root = makeWorkspace();
    try {
      resolveWorkspace(join(root, "nope"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(WorkspaceResolutionError);
      expect((e as WorkspaceResolutionError).reason).toBe("not-found");
    }
  });

  it("throws not-a-directory when the path is a file", () => {
    const root = makeWorkspace();
    expect(() => resolveWorkspace(join(root, "ever.yml"))).toThrow(/not an ever-workspace directory/);
  });

  it("throws missing-ever-yml when ever.yml is absent", () => {
    const bare = mkdtempSync(join(tmpdir(), "ever-bare-"));
    made.push(bare);
    expect(() => resolveWorkspace(bare)).toThrow(/no ever.yml/);
  });

  it("throws missing-projects when projects/ is absent", () => {
    const noProj = mkdtempSync(join(tmpdir(), "ever-noproj-"));
    made.push(noProj);
    writeFileSync(join(noProj, "ever.yml"), "team: acme\n", "utf8");
    expect(() => resolveWorkspace(noProj)).toThrow(/no projects\//);
  });

  it("tryResolveWorkspace returns null on a resolution error, the resolved view on success", () => {
    const root = makeWorkspace();
    expect(tryResolveWorkspace(join(root, "nope"))).toBeNull();
    expect(tryResolveWorkspace(root)?.root).toBe(root);
  });
});

describe("readRegistry + listProjectFiles", () => {
  const projectYaml = (name: string) =>
    `name: ${name}\ndataRepo:\n  host: github\n  owner: acme\n  repo: ${name}\nsetup: {}\n`;

  it("reads the whole workspace into the typed model (config/team/projects/state)", () => {
    const root = makeWorkspace({
      projects: { "alpha.yml": projectYaml("alpha"), "beta.yml": projectYaml("beta") },
      state: { "guidance.md": "# notes" },
    });
    const ws = resolveWorkspace(root);
    const model = readRegistry(ws);
    expect(model.config.team).toBe("acme");
    expect(model.team.members[0]?.handle).toBe("ada");
    expect(model.projects.map((p) => p.name).sort()).toEqual(["alpha", "beta"]);
    expect(model.state.files["guidance.md"]).toBe("# notes");
  });

  it("returns an empty projects list + empty state on a first-run workspace", () => {
    const ws = resolveWorkspace(makeWorkspace());
    const model = readRegistry(ws);
    expect(model.projects).toEqual([]);
    expect(model.state.files).toEqual({});
  });

  it("listProjectFiles returns the sorted *.yml entries (skipping non-yml + dirs)", () => {
    const root = makeWorkspace({ projects: { "z.yml": projectYaml("z"), "a.yml": projectYaml("a"), "readme.txt": "x" } });
    mkdirSync(join(root, "projects", "nested.yml"), { recursive: true }); // a dir that ends in .yml
    const files = listProjectFiles(resolveWorkspace(root));
    expect(files.map((f) => f.endsWith("a.yml") || f.endsWith("z.yml"))).toEqual([true, true]);
    expect(files.some((f) => f.endsWith("readme.txt"))).toBe(false);
  });

  it("throws a readable error when team.yml is missing", () => {
    const ws = resolveWorkspace(makeWorkspace({ team: false }));
    expect(() => readRegistry(ws)).toThrow(/Missing team.yml/);
  });

  it("throws a YAML-parse error naming the offending file when ever.yml is malformed", () => {
    const root = makeWorkspace();
    // Overwrite ever.yml with invalid YAML (an unterminated flow mapping) -> readYaml catch arm.
    writeFileSync(join(root, "ever.yml"), "team: [unterminated\n", "utf8");
    const ws = resolveWorkspace(root);
    expect(() => readRegistry(ws)).toThrow(/Failed to parse YAML in .*ever\.yml/);
  });
});

describe("createProject + buildProjectEntry", () => {
  it("builds a typed entry applying the github host default (pure, no I/O)", () => {
    const entry = buildProjectEntry({ name: "p", dataRepo: { owner: "acme", repo: "p" } });
    expect(entry.dataRepo.host).toBe("github");
    expect(entry.name).toBe("p");
  });

  it("writes a schema-valid registry entry to projects/<name>.yml", () => {
    const ws = resolveWorkspace(makeWorkspace());
    const { entry, path } = createProject(ws, { name: "alpha", dataRepo: { owner: "acme", repo: "alpha" } });
    expect(entry.name).toBe("alpha");
    expect(path).toBe(projectEntryPath(ws, "alpha"));
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, "utf8")).toMatch(/name: alpha/);
  });

  it("rejects an unsafe name (path separators / leading dot)", () => {
    const ws = resolveWorkspace(makeWorkspace());
    expect(() => createProject(ws, { name: "../escape", dataRepo: { owner: "a", repo: "b" } })).toThrow(/Invalid project name/);
  });

  it("rejects a name longer than the max length", () => {
    const ws = resolveWorkspace(makeWorkspace());
    expect(() =>
      createProject(ws, { name: "x".repeat(5), dataRepo: { owner: "a", repo: "b" }, maxNameLength: 3 }),
    ).toThrow(/at most 3 characters/);
  });

  it("throws DuplicateProjectError when the entry already exists", () => {
    const ws = resolveWorkspace(makeWorkspace());
    createProject(ws, { name: "dup", dataRepo: { owner: "a", repo: "b" } });
    try {
      createProject(ws, { name: "dup", dataRepo: { owner: "a", repo: "b" } });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DuplicateProjectError);
      expect((e as DuplicateProjectError).projectName).toBe("dup");
    }
  });

  it("RETHROWS a non-EEXIST write error (e.g. ENOENT when projects/ is gone) — isErrnoException arm", () => {
    const root = makeWorkspace();
    const ws = resolveWorkspace(root);
    // Remove the projects/ dir AFTER resolving -> writeFileSync to a missing parent throws ENOENT,
    // which isErrnoException recognizes but (not EEXIST) rethrows unchanged.
    rmSync(join(root, "projects"), { recursive: true, force: true });
    expect(() => createProject(ws, { name: "p", dataRepo: { owner: "a", repo: "b" } })).toThrow(
      /ENOENT/,
    );
  });
});
