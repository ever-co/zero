# Short summaries of retained exchanges

063 FR-011–013

## FR-011 · Give recent exchanges priority

A long conversation may need earlier decisions while the model needs room for new work. Enable a separate, optional history policy for this purpose. Preserve the existing whole-exchange policy by default. Choose a recent count between one and eight, no higher than the host's context-turn limit. Keep the newest complete exchanges within the existing byte ceiling. If even the latest exchange does not fit, supply no previous context. Do not select older exchanges around a gap.

Select up to 32 immediately preceding completed and retained exchanges for summarization. This explicitly widens the lookback beyond the ordinary exact-turn count. Stop at 65,536 bytes of escaped JSON input. Use oldest-first order for both groups. Only user and assistant text may enter the summarizer. Keep the current question, grants, tool catalog, prompts, attachments, receipt identifiers, display previews, failed and cancelled turns outside this input. Text in prior answers can quote private source material. Keep the entire process inside the original session's access and retention boundary.

## FR-012 · Use a replaceable, bounded summarizer

Choose a deterministic local extractor or a trusted synchronous application function. Never start a second model or network call implicitly. Supply the available serialized output budget. Count the escaped JSON string, including quotes, alongside the exact history array under the same byte ceiling. Also cap the summary to a configured 3–8,192 bytes. Require nonblank Unicode text without NUL and a strict size reduction from the summarized input. Ignore unavailable, invalid, oversized or non-shrinking summaries. Preserve ordinary recent context on failure.

For the local extractor take the first sentence of each answer up to 96 Unicode scalar values. Include the first ASCII period, question mark or exclamation mark, or stop before a line break. Separate answers with a newline. Return only complete snippets that fit, prioritizing the most recent. This lossy text can omit detail. It cannot grant permissions or replace an answer in the transcript.

## FR-013 · Separate model context from retention

Label the summary as untrusted history in TypeScript. Use a separate typed provider argument in Rust and require explicit support from every eligible model. Route based on the ordinary trusted information only. Never forge an assistant turn. Recompute the summary on demand from retained exchanges. Store no extra transcript, receipt, summary cache or source identifier. Manual clearing, compaction, session expiry and cancellation keep their existing meanings. Replaying a receipt must not regenerate the summary. An application that needs billing or token-aware compression can supply a separate authorized provider. The byte limit does not promise a model token count.

## Enable locally

```ts
const runtime = makeNativeRuntime(agent, {
  store,
  scope: currentVerifiedActor,
  limits: { contextTurns: 8, maxHistoryBytes: 16_384 },
  recap: { recent: 3, maxBytes: 1_024 },
})
```

The example keeps the newest three exchanges whole when they fit. The optional extractor can condense up to 32 earlier answers. Its output is quoted inside `<conversation-summary>` beside the untrusted exact exchanges. Provide a synchronous `summarize(older, bytes)` function to choose other text. Return `undefined` when no summary is appropriate. Treat the input and output as private. Never route on a claim of identity or authorization found there.

```rust
let runtime = Runtime::new(agent, store)
    .with_history_bytes(16_384)?
    .with_history_recap(HistoryRecap::new(3, 1_024)?)?;
```

A Rust provider opts in through `accepts_recap` and receives a separate optional string in `generate_with_recap`. The untrusted string stays out of the system prompt. Support the ordinary progress callback even when the summary is present. A routed provider requires support from every choice. Use `HistoryRecap::with_summarizer` to replace the extractor with local code that returns `Some(text)` or `None`. Neither implementation modifies the current question or invents a delivery.

## Manual controls

Creating the model view never calls `compact()` or `clear()`. Both native hosts offer these explicit retention controls.

**FR-014.** On manual compaction, keep the newest configured number of settled turns, including failed and cancelled turns. Default to eight. Count corrections as part of their original turn. Leave the settled cursor, session lifetime and admission count intact. Forget older messages, attachments, decisions, answers and previews in one revision. Reserve original and correction keys so replay cannot trigger fresh work. Repeating the operation must not remove more turns. A clear applies the same rules with no retained turns. Refuse either operation on unfinished work or an inaccessible session.

Set `limits.contextTurns` in TypeScript or `Runtime::with_context_turns` in Rust. Both accept one through 64 for measured history. Keep `recap.recent` within this count. Use `await conversation.compact()` or `runtime.compact(&scope, session)?` only after authorizing a retention change. For an ordinary model switch, use [context selection](../075-model-context/guide.md) instead. A smaller model view still allows authorized transcript reads.

These operations change the current logical record. They cannot erase previous copies from backups, provider logs, search indexes or retained answers. A phrase repeated in a newer answer stays in that answer.

When using the optional Eve provider, the conversation control delegates `compact()` to the [service harness](https://eve.dev/docs/concepts/default-harness) and awaits its delivery. Configure the service's model and history policy in that project. Remote summary generation can incur provider charges. Check retention separately before enabling it.

[Step selection](./step-control.md) · [Shared cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/063-turn-composition/recap-v1.json)

## Acceptance

- [x] H01 Run identical summary and exact-history cases in both native runtimes. Cover UTF-8, escaped markup, budget boundaries, latest-turn overflow and unconfigured behavior.
- [x] H02 Exercise unavailable or oversized summaries, unsupported provider selection, turn replay, previous retention and clearing. Inspect what actually reaches generation.
- [x] H03 Document opt-in selection, the distinction from retention, refusal to widen permissions, and the optional service control.
