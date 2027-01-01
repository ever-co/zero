/** 058 FR-005, 059 T005. Public articles and request-local, private reading desks. */
import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { makeOutput, makeSourceRef, type AgentProvider, type ConversationControls, type Prompt } from "@ever-zero/core";
import { project, type UINode } from "@ever-zero/kit-html";
import { createDefaultCache, createDocumentApplication, type RenderPlan } from "@ever-zero/runtime";
import { z } from "zod";
import { createRecall } from "@ever-zero/plugin-recall";

export const reader = new AsyncLocalStorage<string>();
export function principal() {
  const name = reader.getStore();
  if (!name) throw new Error("Missing reader");
  return name;
}

const article = [
  "The reading room opens at nine.",
  "Library cards are available from reception.",
  "The garden closes at sunset.",
];
const node = z.strictObject({
  type: z.enum(["Main", "Article", "Paragraph"]),
  props: z.strictObject({ text: z.string().optional() }),
  get children() { return z.array(node); },
});

function kit({ type, props, children }: z.infer<typeof node>): UINode {
  return { component: type, props, children: children.map(kit) };
}

const site = JSON.parse(readFileSync(new URL("../../../docs/specs/058-portable-web/library-site-v1.json", import.meta.url), "utf8"));
const source = "local:library/v1";
export function library(sessions: Map<string, ConversationControls>) {
  async function document(prompt: Prompt) {
    const { route } = z.object({ route: z.enum(["/", "/desk"]) }).parse(prompt);
    let title = "Central Library";
    let lines = article;
    if (route === "/desk") {
      const owner = principal();
      const journal = await sessions.get(owner)?.inspect?.();
      if (!journal) throw new Error("Missing journal");
      title = "Reading desk for " + owner;
      lines = ["Questions submitted: " + journal.turns.length];
      const last = journal.turns.at(-1);
      if (last) lines.push(last.message ?? "", last.text ?? "Answer unavailable.");
    }
    const ir = node.parse({
      type: "Article", props: { text: title },
      children: lines.map(text => ({ type: "Paragraph", props: { text }, children: [] })),
    });
    const plan: RenderPlan = { ir, links: [], provenance: [{ uri: source, kind: "collection" }] };
    return { output: makeOutput({ plan: ir, schema: node }), plan };
  }
  const agent: AgentProvider = {
    async generate(prompt) {
      const { output, plan } = await document(prompt);
      return { ...output, ...plan };
    },
    async *stream(prompt) { yield { kind: "final", ...await document(prompt) }; },
  };
  return createDocumentApplication({
    agent,
    grounding: { async retrieve() { return [makeSourceRef({ id: source, uri: source, snippet: article.join("\n") })]; } },
    cache: createDefaultCache(),
    transformer: { async compile() { throw new Error("No compilation"); } },
    render: {
      kitVersion: "1.0.0", schema: node,
      project(plan, audience) {
        const view = audience === "agent-json" ? "agent-json"
          : audience === "agent-md" ? "agent-markdown" : "human-html";
        const root = kit(node.parse(plan.ir));
        const surface = project({ catalogId: "ever-zero.web", catalogVersion: "1.0.0", root }, view);
        const type = view === "human-html" ? "text/html" : view === "agent-json" ? "application/json" : "text/markdown";
        return { body: new Response(surface.body).body!, contentType: type + "; charset=utf-8" };
      },
    },
  }, {
    site,
    routes: [
      { pattern: "/", access: "public", layouts: ["Main"] },
      { pattern: "/desk", access: "private", layouts: ["Main"] },
    ],
    authorize: () => sessions.has(reader.getStore() ?? ""),
  });
}

async function preference() {
  const scope = { application: "guide-local-books", tenant: "local", principal: principal() };
  const lookup = createRecall({
    scope,
    source: { kind: "lexical", notes: [{
      scope: { ...scope, principal: "reader" }, id: "reader-only",
      text: "Preferred reference format is magnified print.",
    }] },
    allow: owner => owner.principal === principal() && owner.tenant === "local",
  });
  const facts = await lookup.search({ query: "reference format", limit: 1 });
  return facts.some(hit => hit.text.includes("magnified print")) ? "Large print." : "No preference.";
}

export const localAnswers: AgentProvider = {
  async generate(prompt) {
    const intent = typeof prompt === "string" ? prompt : String(prompt.intent);
    const line = intent.split("\n").findLast(s => s.startsWith("Message: "));
    const text = line === 'Message: "recall-format"' ? await preference()
      : line?.includes("garden") ? article[2] : line?.includes("reading room") ? article[0] : "No matching passage.";
    return makeOutput({ plan: { type: "text", props: { text } }, schema: z.unknown() });
  },
  async *stream(prompt, opts) { yield { kind: "final", output: await this.generate(prompt, opts) }; },
};
