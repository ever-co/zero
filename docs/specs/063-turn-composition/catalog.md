# Tool discovery and execution

A model can find a tool by a short name without reading every description in a large private registry. The application still controls which tools the current caller may see and which validated inputs each may accept. Bind any provider through the host's catalog. The [TypeScript guide](./guide.md) shows a local tool. A Rust host can opt into the same search contract with the `catalog` feature.

## Selection and ranking

**FR-015.** Use two identifiers of at most 31 ASCII characters, starting with a lowercase letter, followed by lowercase letters, digits, underscores or hyphens. Join the namespace and name with a period. Reject duplicate identities and invalid metadata at selection. A catalog has at most 128 entries. A search accepts a nonblank query of at most 96 UTF-16 code units and an optional integer limit between 1 and 50. Default to eight hits. Use the same 8 KiB request and 16 KiB data limits as a call.

When the first word contains a period, restrict candidates to the named namespace before requesting grants. A trailing period requests the namespace itself. Match without regard to case. Prefer exact qualified identities, then exact local names, exact namespaces, prefixes and finally matches containing every whitespace-separated keyword across the name and description. Keep registration order within a rank. Preserve the existing correction for a command used as a search term.

Filter each candidate by current grants before counting it. Publish only complete entries within the count and byte limits. If the next hit does not fit, stop. A search that fails, exceeds its budget or loses authorization cannot grant new visibility. Do not return private counts, hints about other namespaces or details of failed checks.

## Native Rust host

**FR-016.** Attach a trusted policy and an approved model to the conversation runtime. Configure independent caps for model steps and operations. Require explicit provider support, including every candidate in a routed group. Reject repeatable steering on a tool-enabled runtime. Run selection after approval and before the first step. Pass the authenticated scope, session and receipt to host policy only. The model sees the question, retained context and untrusted tool observations. Require a live reservation before and after each policy, model or tool operation.

**FR-017.** A model step returns an answer or one request. Re-evaluate the approved namespaces and retained observation count before each step. Forget discoveries when a namespace is removed or a result is trimmed. Never grant a call on an inferred name. Validate the argument object, authorize the resulting input and execute that same value. Treat failed validation, policy denial, unavailable tools and oversized results alike. Never repeat an effect to fix an answer. On lost ownership or step exhaustion refuse generation. A receipt replay must not select or run anything.

## Verification

Run the [same searches](./catalog-v1.json) in both languages and inspect the actual subsequent tool requests. Exercise the native session around the loop, including a second worker cancelling an admitted turn. See [acceptance tasks](./tasks.md).

## Bind a model in Rust

Run the offline library example from `rust/agent`.

```sh
cargo run --locked --features catalog --example catalog
```

The example registers a reading room lookup. The reader can discover the name, supply a validated room and obtain today's hours. A guest receives no listing. Sending the same question with the original operation key recovers the answer. Replace the example's fixed actor check with a fresh decision from the application's identity service.

```rust
use ever_zero_agent::{Runtime, catalog::{Binding, CatalogAgent}};

let binding = Binding::new(library_policy).limits(6, 8)?;
let host = Runtime::new(CatalogAgent(next_step), store)
    .with_catalog(binding)?;
```

Supply a `Policy` implementation and a model function that accepts `Step` and returns a `Decision`. The two limits cover model steps and total tool operations in that order. On each step, send the model only authorized content and its retained observations. Translate `catalog_search` and `catalog_call` into `Decision::Search` and `Decision::Call` with the parsed argument object. Stop with `Decision::Answer`. Use `Policy::plan` to change the permitted namespaces or shorten the observation history. The caller binding stays in the policy. No catalog signature conveys a grant.

The simple adapter uses synchronous text generation. For previews, file support or a provider-enforced output ceiling, implement the corresponding `AgentProvider` capabilities and drive `Driver::run` in `generate_with_catalog`. A `WindowedAgent` fits the initial history. The model adapter must count later observations, tool schemas and output framing against its actual limit on each step. The built-in byte ceilings do not measure model tokens.

The runtime checks session ownership before and after each grant. An external service may still accept a request while the host is being cancelled. Bind tools to read-only work or require an independent operation key, authorization and durable receipt at the point of effect. A replay of a completed answer never invokes the tool. A worker interrupted mid-call may need reconciliation.
