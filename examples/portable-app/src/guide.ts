import { makeOutput, makeSourceRef, type AgentProvider, type Prompt } from "@ever-zero/core";
import { createDefaultCache, createDocumentApplication, type RenderPlan } from "@ever-zero/runtime";
import { project, type UINode } from "@ever-zero/kit-html";
import { z } from "zod";
import { page, type Notebook } from "./view.js";
import { walks, summary } from "./walks.js";

const pages = [
  { path: "/", title: "Two walks by the lake", body: "A short riverside loop or a longer climb through juniper woodland" },
  ...walks.map(w => ({ path: w.path, title: w.name, body: `${summary(w)}. ${w.description}` })),
  { path: "/app", title: "Your trail notebook", body: "Ask about the shorter walk, the ridge or how much time to allow." },
];
export const publicPaths = ["/", ...walks.map(w => w.path)];

const text = z.object({ type: z.literal("text"), props: z.object({ text: z.string() }) });
const node = z.strictObject({
  type: z.enum(["Main", "Section", "Hero", "Paragraph"]),
  props: z.strictObject({ text: z.string().optional(), path: z.string().optional() }),
  get children() { return z.array(node); },
});

function kitNode({ type, props, children }: z.infer<typeof node>): UINode {
  return { component: type, props, children: children.map(kitNode) };
}

// The native session supplies its latest message as JSON following the history block.
// A matching line from the current attachments takes precedence over the public guide.
// User text is JSON-escaped by the native session and cannot supply its own file block.
function answer(prompt: Prompt) {
  const input = typeof prompt === "string" ? prompt : String(prompt.intent);
  const line = input.split("\n").findLast(s => s.startsWith("Message: "));
  const question: string = line ? JSON.parse(line.slice(9)) : "";
  const block = input.split("\n").findLast(s => s.startsWith("<file-data>") && s.endsWith("</file-data>"));
  if (block) {
    const notes = z.array(z.object({ text: z.string() })).parse(JSON.parse(block.slice(11, -12)));
    const terms = question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
    for (const note of notes) {
      const match = note.text.split(/\r?\n/).find(s => terms.some(term => s.toLowerCase().includes(term)));
      if (match) return "From your notes · " + [...match.trim()].slice(0, 320).join("");
    }
  }
  const selected = /short|willow|river|easy|boardwalk/i.test(question) ? walks[0]
    : /long|ridge|juniper|lookout|climb/i.test(question) ? walks[1] : undefined;
  return selected ? `${selected.name} · ${summary(selected)}. ${selected.description}`
    : walks.map(w => `${w.name} · ${summary(w)}`).join("\n");
}

const source = "local:lake-guide/v1";
function document(prompt: Prompt) {
  const { route } = z.object({ route: z.string() }).parse(prompt);
  const entry = pages.find(p => p.path === route);
  if (!entry) throw new Error("Unmapped walk");
  const ir = node.parse({
    type: "Hero", props: { text: entry.title, path: route },
    children: [{ type: "Paragraph", props: { text: entry.body }, children: [] }],
  });
  const plan: RenderPlan = { ir, links: [], provenance: [{ uri: source, kind: "collection" }] };
  // Supply the core output and runtime plan on the same terminal event.
  return { output: makeOutput({ plan: ir, schema: node }), plan };
}

export const offline: AgentProvider = {
  async generate(prompt) {
    if (typeof prompt === "object" && "route" in prompt) {
      const { output, plan } = document(prompt);
      return { ...output, ...plan };
    }
    const plan = text.parse({ type: "text", props: { text: answer(prompt) } });
    return makeOutput({ plan, schema: text });
  },
  async *stream(prompt) {
    yield { kind: "final", ...document(prompt) };
  },
};

export function guide(notebook: () => Notebook | undefined) {
  return createDocumentApplication({
    agent: offline,
    grounding: { async retrieve() { return [makeSourceRef({ id: source, uri: source, snippet: JSON.stringify(walks) })]; } },
    cache: createDefaultCache(),
    transformer: { async compile() { throw new Error("No code generation in this guide"); } },
    render: {
      kitVersion: "lake-guide-1", schema: node,
      project(plan, audience) {
        const root = kitNode(node.parse(plan.ir));
        const view = audience === "agent-json" ? "agent-json"
          : audience === "agent-md" ? "agent-markdown" : "human-html";
        const surface = project({ catalogId: "lake-guide", catalogVersion: "1", root }, view);
        let body = surface.body;
        if (view === "human-html") {
          const path = root.children?.[0]?.children?.[0]?.props.path;
          const entry = pages.find(p => p.path === path);
          if (!entry) throw new Error("Unexpected guide layout");
          body = page(entry.title, body, entry.path, entry.path === "/app" ? notebook() : undefined);
        }
        const media = view === "human-html" ? "text/html" : view === "agent-json" ? "application/json" : "text/markdown";
        return { body: new Response(body).body!, contentType: media + "; charset=utf-8" };
      },
    },
  }, {
    routes: [
      { pattern: "/", access: "public", layouts: ["Main", "Section"] },
      { pattern: "/walks/:slug", access: "public", layouts: ["Main", "Section"] },
      { pattern: "/app", access: "private", layouts: ["Main", "Section"] },
    ],
    authorize: () => !!notebook(),
  });
}
