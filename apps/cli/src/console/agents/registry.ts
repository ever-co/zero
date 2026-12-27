/**
 * console/agents/registry — load + validate specialist sub-agent definitions (T035, FR-016, FR-018).
 *
 * Sub-agents live as `.ever/agents/<name>.md` files with YAML front-matter validated against
 * `agent-def.schema.json`. Each agent carries its OWN context window and a SCOPED tool set; the tool
 * set is a least-privilege subset gated by the permission model — an agent MUST NOT touch a seam its
 * scope does not grant, nor bypass the active mode/hooks (§70.4, NFR-004, Principle 9).
 *
 * Sub-agent definitions are facts under `.ever/`, repo-versioned and reviewable (Principle 1).
 *
 * RESOLVED: isolation is CONFIGURABLE PER AGENT — the
 * schema's `context` field accepts `separate` (own context window, the default) OR `shared` (a scoped
 * prompt over the same data repo); the registry honors whichever each def declares.
 */

import { promises as fs, readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
// The agent-def schema declares `$schema: draft 2020-12`, so we must use the draft-2020-12 Ajv
// build — the default `Ajv` only ships the draft-07 meta-schema and throws "no schema with key or
// ref .../2020-12/schema" when compiling. (`ajv/dist/2020` exports a named `Ajv2020`.)
import { Ajv2020 as Ajv } from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv";
import type { SubAgentDef } from "../contracts-v2.js";

// Read the bundled JSON Schema from disk (the monorepo build is plain `tsc`, which does not copy
// JSON assets — so we resolve the schema next to this module rather than `import`-ing it). The
// schema ships in the package `files`. We try the co-located file (works when running from `src`,
// e.g. tests + the `exports["."]` default) and fall back to the `src/` copy when running from `dist`.
function loadSchema(): object {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "agent-def.schema.json"),
    // dist/console/agents → ../../../src/console/agents (the shipped source copy).
    path.resolve(here, "..", "..", "..", "src", "console", "agents", "agent-def.schema.json"),
  ];
  for (const candidate of candidates) {
    try {
      return JSON.parse(readFileSync(candidate, "utf8")) as object;
    } catch {
      /* try the next candidate. */
    }
  }
  throw new Error("agent-def.schema.json not found alongside the agents registry module.");
}

const agentDefSchema = loadSchema();

/** The raw front-matter shape an agent file declares (validated against the JSON Schema). */
interface AgentFrontMatter {
  name: string;
  description: string;
  tools: string[];
  context?: "separate" | "shared";
  model?: string;
  effort?: string;
  background?: boolean;
}

const ajv = new Ajv({ allErrors: true, strict: false });
const validateFrontMatter: ValidateFunction<AgentFrontMatter> = ajv.compile<AgentFrontMatter>(
  agentDefSchema as object,
);

/** A validation failure for an agent definition (surfaced clearly, never silently dropped). */
export class AgentDefError extends Error {
  readonly code = "agent-def-invalid" as const;
  constructor(readonly file: string, readonly errors: string) {
    super(`Invalid agent definition "${file}": ${errors}`);
    this.name = "AgentDefError";
  }
}

/** Split a Markdown file's leading `---` YAML front-matter from its body. */
function splitFrontMatter(raw: string): { frontMatter: unknown; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (match === null) return { frontMatter: {}, body: raw };
  return { frontMatter: parseYaml(match[1] ?? "") as unknown, body: match[2] ?? "" };
}

/** Map validated front-matter to the `SubAgentDef` contract (defaults applied per the schema). */
function toSubAgentDef(fm: AgentFrontMatter): SubAgentDef {
  return {
    name: fm.name,
    description: fm.description,
    tools: fm.tools,
    context: fm.context ?? "separate",
    ...(fm.model !== undefined ? { model: fm.model } : {}),
    background: fm.background ?? false,
  };
}

/** The sub-agent registry over `.ever/agents/`. */
export class SubAgentRegistry {
  private readonly dir: string;

  constructor(repoRoot: string) {
    this.dir = path.join(repoRoot, ".ever", "agents");
  }

  /** The absolute directory this registry reads agent definitions from (`<repo>/.ever/agents`). */
  get directory(): string {
    return this.dir;
  }

  /** Whether `.ever/agents/<name>.md` exists (does NOT validate it — use {@link load} for that). */
  async has(name: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.dir, `${name}.md`));
      return true;
    } catch {
      return false;
    }
  }

  /** Parse + validate one `.ever/agents/<name>.md`. Throws `AgentDefError` on a schema violation. */
  async load(name: string): Promise<SubAgentDef> {
    const file = path.join(this.dir, `${name}.md`);
    const raw = await fs.readFile(file, "utf8");
    const { frontMatter } = splitFrontMatter(raw);
    if (!validateFrontMatter(frontMatter)) {
      const errors = (validateFrontMatter.errors ?? [])
        .map((e: { instancePath?: string; message?: string }) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`)
        .join("; ");
      throw new AgentDefError(file, errors);
    }
    return toSubAgentDef(frontMatter as AgentFrontMatter);
  }

  /** List every valid agent definition under `.ever/agents/` (deterministic, sorted by name). */
  async list(): Promise<readonly SubAgentDef[]> {
    let files: string[] = [];
    try {
      files = (await fs.readdir(this.dir)).filter((f) => f.endsWith(".md"));
    } catch {
      return [];
    }
    const defs: SubAgentDef[] = [];
    for (const f of files.sort()) {
      try {
        defs.push(await this.load(path.basename(f, ".md")));
      } catch {
        /* skip an invalid definition rather than fail the whole listing (surfaced via `load`). */
      }
    }
    return defs;
  }

  /** Scaffold a new `.ever/agents/<name>.md` with valid front-matter (the `0 agents create` body). */
  async create(def: { name: string; description: string; tools: readonly string[] }): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, `${def.name}.md`);
    const fm = [
      "---",
      `name: ${def.name}`,
      `description: ${JSON.stringify(def.description)}`,
      `tools: [${def.tools.join(", ")}]`,
      "context: separate",
      "background: false",
      "---",
      "",
      `# ${def.name}`,
      "",
      def.description,
      "",
    ].join("\n");
    await fs.writeFile(file, fm, "utf8");
    return file;
  }
}

/**
 * Whether a tool is within an agent's SCOPED set — an agent cannot touch a seam its scope does not
 * grant (FR-018, NFR-004). The active permission mode still gates the write on top of this check.
 */
export function agentMayUse(def: SubAgentDef, tool: string): boolean {
  return def.tools.includes(tool);
}
