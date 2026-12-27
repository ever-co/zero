# `@ever-zero-example/hello-ever`

> A runnable end-to-end proof that the Ever Zero framework renders a page: boot the kernel, resolve
> providers by token, run the fixed pipeline for route `/`, and lower the IR to real kit-html HTML —
> mocking **only** the model and the retrieval backend.

This is the repo's smoke example (the root README's Quickstart). It wires the **real** framework
packages — `@ever-zero/kernel`, `@ever-zero/runtime`, `@ever-zero/kit-html`, `@ever-zero/core`, `@ever-zero/plugin` —
against the sample facts in `data/`. **Nothing in the pipeline itself is mocked**: cache, tier
selection, the faithfulness gate, and projection are the real runtime code.

## How to run

From the repo root (Node 24+, pnpm 9):

```bash
pnpm install
pnpm --filter @ever-zero-example/hello-ever start   # tsx src/run.ts
```

No model key, no network. The agent here is a deterministic in-file mock `AgentProvider` (an "echo"
agent defined in `src/run.ts` and provided through a `EverPlugin` via the real `@ever-zero/core` tokens) —
so the example runs fully offline by construction.

## What happens, step by step

1. **Load the facts** — `src/run.ts` reads `data/home.yml` (site name, headline, subhead, CTA).
2. **Boot the kernel** — `bootFromPlugins` loads a tiny in-file plugin that `provides` the mock
   `AgentProvider` and a file-reading `GroundingProvider` through the typed `@ever-zero/core` tokens
   (`AgentProviderRef`, `GroundingProviderRef`); providers are resolved **once** at boot (§75.3).
3. **Build the runtime** — `createRuntime` assembles the fixed conductor (Ingress → Resolve → Ground
   → Cache → Generate → Validate → Project → Persist) with a **real** in-memory cache
   (`createDefaultCache`) and `@ever-zero/kit-html` as the `RenderEngine`.
4. **Handle a request** — `runtime.handle(new Request("https://acme.local/"))` renders route `/`;
   the served body is genuine kit-html output lowered from the catalog-agnostic core IR.
5. **Prove the faithfulness gate** — the mock agent deliberately cites a fabricated provenance URI
   (`datarepo:pages/INVENTED.md`) that grounding never returns; the **real** validate stage strips
   it (FR-010). Grounding is load-bearing, not decorative.

Expected output: the rendered HTML, then a one-line summary like

```
--- hello-ever: 200 text/html; charset=utf-8 | tier=… cache=… | modelCalls=1 retrievals=1 | grounded=true | hallucinationStripped=true | bytes=…
```

## What to look at

- `src/run.ts` — the whole example: mock providers, plugin, kernel boot, runtime, render, summary.
- `data/home.yml` — the facts the page is grounded in; **edit a fact and the rendered page changes**.
- `data/pages/about.md` — a front-matter Markdown source the grounding step also retrieves and cites.
- `package.json` — the five real `workspace:*` framework dependencies; `start` is `tsx src/run.ts`.

## What's real vs mocked

- **Real**: kernel boot + typed provider resolution, the full runtime pipeline (cache, tier
  selection, faithfulness gate, projection), and the kit-html lowering of the IR.
- **Mocked**: only the two true externals — the model (`AgentProvider`, a deterministic local echo)
  and retrieval (`GroundingProvider`, which just reads the `data/` files; no vector DB).

## License

[Apache-2.0](../../LICENSE)
