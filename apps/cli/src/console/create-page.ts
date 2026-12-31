import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planRoutes } from "../ops/plan.js";
import type { ConsoleTool, RepoEdit, ToolContext } from "./contracts.js";

interface PageArgs {
  readonly slug: string;
  readonly title: string;
  readonly body?: string;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** One plain line of user-provided copy. Never accept model-authored facts or markup. */
function excerpt(value: unknown, limit: number, ctx: ToolContext): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit ||
      /[\p{Cc}\p{Zl}\p{Zp}<>{}\[\]\x60]/u.test(value) || !ctx.isPromptExcerpt?.(value.trim())) {
    throw new Error("create-page requires plain text copied exactly from the current prompt.");
  }
  return value.trim();
}

function page(args: PageArgs, ctx: ToolContext): { edit: RepoEdit; markdown: string; route: string } {
  const slug = args?.slug;
  if (typeof slug !== "string" || slug.length > 80 || !SLUG.test(slug) || RESERVED.test(slug)) {
    throw new Error("create-page requires a single lowercase page slug.");
  }
  const title = excerpt(args.title, 160, ctx);
  const lines = ["# " + title];
  if (args.body !== undefined) lines.push("", excerpt(args.body, 4000, ctx));
  const path = "content/" + slug + ".md";
  const markdown = lines.join("\n") + "\n";
  return {
    edit: { path, target: "content", diff: pageDiff(path, markdown) },
    markdown,
    route: slug === "index" ? "/" : "/" + slug,
  };
}

/** A new-file patch. A missing final newline must not match what the tool wrote. */
export function pageDiff(path: string, markdown: string): string {
  const lines = markdown.split("\n");
  if (lines.pop() !== "") throw new Error("Page text must end with a newline.");
  return ["--- /dev/null", "+++ b/" + path, "@@ -0,0 +1," + lines.length + " @@",
    ...lines.map((line) => "+" + line)].join("\n") + "\n";
}

/** Create one page through the same gate as edit-guidance. No replacement or free-form paths. */
export function createPageTool(repoRoot: string): ConsoleTool<PageArgs, { edit: RepoEdit }> {
  return {
    name: "create-page",
    description: "Create a new page from the supplied text. For the home page (/) always set slug to \"index\".",
    source: "builtin",
    kind: "edit",
    capabilities: ["edit"],
    inputSchema: {
      type: "object",
      description: "Create a new Markdown page from the user's words. Ask for missing facts.",
      properties: {
        slug: { type: "string", pattern: SLUG.source, maxLength: 80, description: "Use index for the home page." },
        title: { type: "string", maxLength: 160, description: "Exact plain text from this user prompt." },
        body: { type: "string", maxLength: 4000, description: "Optional single line quoted from the same prompt." },
      },
      required: ["slug", "title"],
      additionalProperties: false,
    },
    previewEdit: (args, ctx) => page(args, ctx).edit,
    async invoke(args, ctx) {
      const { edit, markdown, route } = page(args, ctx);
      const dir = join(repoRoot, "content");
      const stat = await lstat(dir).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
        return null;
      });
      if (stat && !stat.isDirectory()) throw new Error("create-page requires a local content directory.");
      const existing = await planRoutes(repoRoot);
      if (existing.some((item) => item.route.toLowerCase() === route)) {
        throw new Error("create-page: route already exists at " + route);
      }
      if (!stat) await mkdir(dir);
      await writeFile(join(repoRoot, edit.path), markdown, { flag: "wx" });
      return { edit };
    },
  };
}
