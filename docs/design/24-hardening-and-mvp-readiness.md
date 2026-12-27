---
title: Part XXIV · Tuning Seams & Offline Rendering
sidebar_position: 33
description: "Optional tuning parameters in the runtime, the deterministic offline provider, and how capabilities that need a credential report that it is missing."
format: md
---

# Part XXIV · Tuning Seams & Offline Rendering

## 77. Tuning seams & offline rendering

New behavior in the framework arrives as *optional* parameters and helpers that default to the existing behavior, so callers do not have to change.


### 77.2 Configurable seams

Each is optional and keeps the default behavior when it is not set:

| Seam | Where | What it lets you tune |
| --- | --- | --- |
| `WatchClassifyOptions` / `DEFAULT_STRUCTURAL_PATHS` | runtime watch (§15.4) | Override the content-vs-structural path table the re-render decision keys on |
| `decide(push, options?)` | deploy adapters (§37) | Pass the classify options through the shared decision without forking it |
| `clampSimilarity` / `resolveSemanticSeam` | two-layer cache (§10) | A clamped [0,1] similarity floor and one resolution of the L2 semantic seam |
| `computeDataVersion(refs, length?)` | grounding (§13) | Configurable data-version hash length |
| `hasSemanticLayer` / `supportsEmbedding` | provider guards (§34) | Capability probes so the runtime degrades cleanly when a provider lacks a seam |
| bus `count()` / `tappedPhases()` | kernel (§31) | Read-only diagnostics over the lifecycle bus — what is tapped, how many taps |


### 77.4 Rendering without a model

`@ever-zero/provider-ai-sdk` ships an offline Agent that satisfies the same `AgentProvider` contract. It synthesizes a deterministic, schema-valid, clearly labelled DEV plan (stamped `meta.offline = true`) through the same `validateOrRepair` boundary as the real path. `MaybeOfflineAgent` probes the credential once: with an AI Gateway key it uses the real model; with no key it renders offline. A checkout without credentials, the examples, and the console therefore all run end to end.

Capabilities that need a credential or an endpoint run the part that does not need it. The ops verbs (`deploy`, `build`, `dev`, `link`, `pull`, `logs`) read the repo and config and assemble the operation plan, then hand the live upload to the resolved deploy target. A missing credential is reported as a typed error, never as a silent success.


**APPENDICES**
