/** 058. The same deterministic source and real HTML projection for unit and browser tests. */
import { z } from "zod";
import { project } from "../../../plugins/kit-html/src/engine/project.js";
import type { UINode, UIPlan } from "../../../plugins/kit-html/src/ir/ir-types.js";
import { makeFakeAgent, makeFakeGrounding, makeProviders, planFor } from "../fakes.js";
import { createDocumentApplication, type DocumentRoute, type DocumentSite, type DocumentDiscovery } from "../../src/index.js";

// Bridge the runtime's type field and the kit's component field at the provider boundary.
const schema = z.strictObject({
  type: z.enum(["Main", "Hero", "Section", "Article", "Paragraph", "Text", "List", "OrderedList"]),
  props: z.strictObject({ text: z.string().optional() }),
  children: z.array(z.unknown()),
});

function runtimeNode(node: UINode): unknown {
  return { type: node.component, props: node.props, children: (node.children ?? []).map(runtimeNode) };
}

function kitNode(value: unknown): UINode {
  const node = schema.parse(value);
  return { component: node.type, props: node.props, children: node.children.map(kitNode) };
}

export function renderedHost(
  fixture: { plan: UIPlan; routes: DocumentRoute[] }, actor?: string, site?: DocumentSite, onRetrieve?: () => void,
  discovery?: DocumentDiscovery,
) {
  return createDocumentApplication(makeProviders({
    agent: makeFakeAgent({ plan: { ...planFor("article"), ir: runtimeNode(fixture.plan.root) } }),
    grounding: makeFakeGrounding({ onRetrieve }),
    render: {
      schema,
      kitVersion: fixture.plan.catalogVersion,
      project(plan, audience) {
        const surface = audience === "agent-md" ? "agent-markdown"
          : audience === "agent-json" ? "agent-json" : "human-html";
        const media = surface === "agent-json" ? "application/json"
          : surface === "agent-markdown" ? "text/markdown" : "text/html";
        const { body } = project({ ...fixture.plan, root: kitNode(plan.ir) }, surface);
        return { body: new Response(body).body!, contentType: media + "; charset=utf-8" };
      },
    },
  }), {
    ...(site ? { site } : {}),
    routes: fixture.routes, discovery,
    authorize: (_, match) => !!actor && match.params.team === actor,
  });
}
