---
title: Appendix E · The Ever Zero Protocol (Sketch)
sidebar_position: 44
description: "A first sketch of the language-agnostic contract from §16, shown in TypeScript-like types for readability. The normative spec would express these as JSON S"
format: md
---

# Appendix E. The Ever Zero Protocol (sketch)

A first sketch of the language-agnostic contract from §16, shown in TypeScript-like types for readability. The normative spec would express these as JSON Schema, mirrored in Zod / pydantic / serde. Illustrative, not final — but enough to show the protocol is small and implementable in any language.


### E.1 The render contract

```
// A Request becomes an Intent; Intent + Grounding becomes a Plan; a Plan projects out.
type Audience = 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler'
interface Intent  { route: string; params: Record<string,string>;
                    audience: Audience; visitor: VisitorContext }
interface Grounding { context: Json; rag?: Retriever; dataVersion: string }
interface Plan    { node: DSLNode; tier: 0|1|2|3; provenance: SourceRef[] }
interface Renderer {
  resolve(req: Request): Intent
  ground(i: Intent): Promise<Grounding>
  render(i: Intent, g: Grounding): Promise<Plan>     // tiered; may stream
  project(p: Plan, a: Audience): Stream<Bytes>        // cheap & deterministic
}
```
*Listing 10 — resolve → ground → render → project. Only render() may call a model.*


### E.2 The component DSL

```
// The model emits a tree of APPROVED components, never raw markup.
interface DSLNode {
  type: string                // must exist in the component kit
  props: Json                 // validated against the kit's schema for `type`
  children?: DSLNode[]
}
// Links are typed: a Route must resolve against the manifest or generation fails.
type Route = { __route: true; path: string }
```
*Listing 11 — Structural validity is what makes output cacheable, safe, and projectable to any audience.*


### E.3 The agent provider

```
// The core primitive is an Agent, not a bare model (§34).
// Skills (SKILL.md), memory (Anthropic memory-tool interface), and tools (AI-SDK
// ToolLoopAgent) are available to render(); grounding stays a separate contract.
interface AgentProvider {
  // render() may run a bounded tool loop, not only emit a tree (§16b).
  generate(p: Prompt, o?: GenOpts): Promise<Output>        // structured UI plan / IR
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>     // ends in a structured Output
}
interface GenOpts {
  skills?: SkillRef[]       // SKILL.md folders, progressive disclosure (§16b)
  memory?: MemoryStore      // .ever/memory/ via the memory-tool interface
  tools?: ToolSet           // AI-SDK tool() defs / MCP servers, joined to the loop
  stopWhen?: StopCondition  // trajectory budget, e.g. stepCountIs(N)
}
// Grounding is a separate contract - RAG / embeddings stay out of the Agent contract.
interface GroundingProvider {
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>
  embed?(text: string): Promise<Vector>
}
// Optional low-level backend (local runtimes): raw + grammar-constrained decode.
interface DecodeBackend {
  complete(p: Prompt, o?: GenOpts): Promise<string>
  constrain(p: Prompt, g: Grammar): AsyncIterable<Token>   // schema-guaranteed output
}
// Backends - hosted (gateway, default), local (vLLM/SGLang/Ollama), in-browser (WebLLM).
```
*Listing 12 — The unit is the Agent (generate / stream + structured Output); the model, its location, and the decode backend are deployment details, not architectural ones.*


### E.4 The cache protocol

```
interface Cache {
  get(key: CacheKey): Promise<Plan | null>     // L1 exact, then L2 semantic
  set(key: CacheKey, plan: Plan, ttl?: Seconds): Promise<void>
  invalidate(tag: Tag): Promise<void>          // e.g. on a data-repo push
}
type CacheKey = Hash<{ route; intent; audience; visitorClass;
                       dataVersion; modelVersion; kitVersion }>
```
*Listing 13 — Versioned keys make invalidation correct by construction.*

> **[KEY] Why the protocol is the product**
> 
> A small, stable protocol plus a conformance suite is what keeps the TypeScript, Python, and Rust implementations equivalent — and what invites other frameworks and cloud providers to *implement* Zero rather than compete with it. The spec outlives any single runtime.

