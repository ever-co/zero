# Web application and Rust conformance

A publisher serves HTML and structured agent data at a stable URL. A private application built on the same facts must not leak its responses into a public cache.

- FR-001. Define versioned, language-neutral request and response policy vectors for content negotiation, allowed methods and cache privacy. Include browser and machine Accept values, quality factors, rejection, HEAD, authentication and cookies. Preserve existing behavior for unmapped routes.
- FR-002. Implement the contract in TypeScript and Rust from shared fixtures. Run both test commands in CI. Document unsupported features. The Rust host must not introduce another facts format.
- FR-003. Connect the policy to a working host path. Demonstrate public and private requests with the same route and data. A private response must bypass public cache reads and writes. Respect Vary and return no body on HEAD.
- FR-004. Evolve toward host-owned server actions. Enforce identity, CSRF, explicit action grants, schema checks, idempotency, invalidation and audit before accepting a mutation. Generated markup cannot register handlers.
- FR-005. Add nested routing, typed parameters, redirects, not-found/error boundaries, metadata, form enhancement, stream cancellation, asset handling, incremental regeneration and deployment adapters in independent conformance cases.

[Delivery plan](../056-portable-agent-runtime/plan.md) · [Acceptance tasks](./tasks.md)
