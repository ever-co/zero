# Grounded page planning

A publisher has already approved the facts on a page. An agent can decide which section to show first and whether to present an approved group as paragraphs, bullets or ordered steps. The publisher keeps control of every word and which formats preserve its meaning.

For example, a library can permit bullets for services and require ordered steps for collection instructions. A short label describes the section to the planner. The planner has no need to see a member's reservation, the actual pickup code or a private address. Send only labels, identifiers and goals that the selected provider is authorized to see.

## Requirements

- **FR-026. Bind the input before planning.** A host supplies a purpose, title and one to 32 ordered sections. Each section has a unique ID, a hint, a heading, one to 12 items and a nonempty set of allowed formats. Reject unknown fields and invalid values before dispatch. Take a private snapshot. A planner receives only the purpose, IDs, hints and allowed formats as JSON data with fixed instructions and a closed response schema. No request headers, member identity, source text, tools or route selection belong in that input.
- **FR-027. Verify the complete decision.** Accept exactly one object with an ordered `sections` array of `{ id, format }` objects. Reject extra fields, omissions, unknown or duplicate IDs and formats outside that section's grant. Never repair, retry or select another model implicitly. A cached decision must pass the same checks against the current brief. Bind a stored decision to the correct access scope, content revision, purpose, policy and schema version outside the model.
- **FR-028. Materialize in both hosts.** Resolve approved references to a single complete `ever-zero.web` plan. A `Main` contains a `Hero` and the selected `Section` nodes. Each section contains the original, ordered paragraphs, optionally wrapped in a `List` or `OrderedList`. Render lists with real list items. Preserve text literally through JSON and Markdown and escape HTML with the standard kit. Reuse the validated plan for every audience and for public static export. The planner cannot supply markup, actions or URLs. A private page must remain outside public artifacts.
- **FR-029. Choose the planner independently.** Support a reviewed local decision without a network dependency. Allow a host planner in either language, an optional structured model binding on both, and an isolated service session in TypeScript. Apply model output limits and reject refusals, incomplete responses, cancellation and unusable results. Keep endpoint selection and credentials in the host. A streaming provider must never expose a partial page. Report a fixed failure without copying diagnostics or input into an error.

## Bounds

Use a lowercase ASCII letter followed by up to 47 lowercase ASCII letters, digits or hyphens for identifiers. All text is well-formed Unicode. Reject empty strings, ASCII control characters, DEL and strings made only of ASCII spaces. Limit purpose to 1024 UTF-8 bytes, hints, title and headings to 256 each and items to 4096 each. Count at most 64 KiB of page text before encoding. The final plan must also meet the document host's 256 KiB serialized limit. The supported format names are `paragraphs`, `bullets` and `steps`.

## Delivery order

1. Check the same local decision in both languages and render the same approved facts for all three audiences. Verify stale grants, source mutation, extra fields, semantic errors and byte limits.
2. Connect replaceable structured model adapters. Check actual model payloads, strict schema selection, bounded output and refusal paths. Reject a model response that cannot be checked.
3. Exercise an authenticated service with a deterministic model, then reuse the layout in the other host. Check that the isolated session ends and no partial result can reach publication.
4. Verify the deployed model's support for strict structured output, retention and billing separately. Never send private page text as a fallback for an unsupported schema.

## Start with a reviewed layout

The [library fixture](../../../packages/runtime/test/web/grounded-v1.json) contains an example brief, a valid decision and rejection cases. The order of entries in the decision controls the final reading order. Items within each section retain their original order.

In TypeScript, pass the resulting plan to the HTML kit. A publisher can serialize the decision without including the page text.

```ts
import { planGroundedPage, type PageBrief } from "@ever-zero/runtime";
import { project } from "@ever-zero/kit-html";

export async function publish(brief: PageBrief, layout: unknown) {
  const page = await planGroundedPage(brief, { layout });
  return {
    html: project(page.plan, "human-html").body,
    markdown: project(page.plan, "agent-markdown").body,
    json: project(page.plan, "agent-json").body,
    decision: JSON.stringify(page.layout),
  };
}
```

In Rust, deserialize the same decision and check it with the current brief. Neither local compiler needs an inference provider.

```rust
use ever_zero_web::{Representation, grounded::{PageBrief, PageLayout}, plan::DocumentError};

fn publish(brief: &PageBrief, decision: &[u8]) -> Result<String, DocumentError> {
    let layout: PageLayout = serde_json::from_slice(decision)
        .map_err(|_| DocumentError::InvalidPlan)?;
    brief.resolve(layout)?.document.project(Representation::Html)
}
```

## Ask a planner once

Select a binding at the server or build boundary. Use `0 integrations plan host/web/model-layout --host rust` or `--host typescript` to see the entry point.

| Binding | Invocation | Host responsibility |
|---|---|---|
| Application callback | `planGroundedPage(brief, { planner }, signal)` or `brief.plan(callback)` | Return an object from the supplied prompt and schema. In Rust the callback returns a result containing a JSON value. |
| SDK model | `createPagePlanner(gateway, { model, maxTokens: 512 })` from `@ever-zero/provider-ai-sdk` | Select a bound model in the gateway chain. Set a deadline and an optional `modelWindow`. Require [structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data) support. |
| Rust chat model | Enable `planning` on `ever-zero-web` and call `brief.plan_with_chat(&model)` | Configure a [compatible transport](../062-rust-agent/chat.md) with a deadline, output allowance and optional local counter. Test the chosen schema on the actual endpoint. |
| Eve service provider | Pass `runtime.pagePlanner()` from a booted `@ever-zero/plugin-runtime-eve` instance | Supply caller authorization and a dedicated planning agent. Disable unrelated memory, tools, channels and side effects in that project. Set limits there. One fresh session per decision ends before the layout is returned. |

The SDK and Rust model paths accept one complete object. The service path requires a settled delivery in the same session with no pending interaction. Unsupported providers, invalid decisions, timeouts and cleanup failures stop the build. A publisher may explicitly choose a reviewed layout after a failure. No binding should retry a paid turn or switch endpoints without a host policy.

## Publication checks

Authorize the request before loading its brief. Derive a public brief separately, then call the document application's static exporter only on approved public paths. A valid layout is not proof of permission to read the underlying data. Keep Markdown as text when handling untrusted values. A consumer that renders Markdown to HTML must disable raw HTML or sanitize it.

The conformance job saves the isolated service's decision with `--save-layout` and passes it to Rust through `EVER_ZERO_TEST_PAGE_LAYOUT`. The two compilers check identical requests, decisions and byte-for-byte projections. Separate application tests verify an unauthorized reader cannot load the private route and that only public facts reach exported files. The deterministic model exercises the local service. Hosted routes still require endpoint-specific checks.
