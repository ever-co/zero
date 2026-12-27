---
title: "Appendix J · A Worked Extension: a GitLab Provider"
sidebar_position: 49
description: "Authoring an extension in full (§47), end to end — a GitProvider for GitLab. It shows the two capability tiers (§35), capability flags, auth by reference,"
format: md
---

# Appendix J. A worked extension: a GitLab provider

Authoring an extension in full (§47), end to end — a `GitProvider` for GitLab. It shows the two capability tiers (§35), capability flags, auth by reference, and the manifest the kernel and the model read.

```
// package.json (excerpt) - the manifest the kernel + model read
{
  "name": "@ever-zero/git-gitlab",
  "ever": {
    "provides": ["ever.git"],          // the GitProvider token (§31)
    "needs": { "net": ["gitlab.com"], "secrets": ["GITLAB_TOKEN"] }
  }
}
```
*Listing 21 — the manifest. The model can read provides/needs to reason about the capability before installing it (§31, §33).*

```
import { definePlugin, GitProviderRef } from '@ever-zero/plugin'
import { Gitlab } from '@gitbeaker/rest'        // control-plane SDK
import gitClone from 'isomorphic-git'           // data-plane (pure JS)

class GitLabProvider implements GitProvider {
  id = 'gitlab'
  capabilities = new Set(['pr', 'webhooks', 'checks'])
  constructor(private auth: GitAuth) {}

  // --- data-plane (works on any remote, §35) ---
  clone(url, ref) { return gitClone({ url, ref, ...this.auth.https() }) }
  readTree(ref, path) { /* isomorphic-git walk */ }
  commit(files, msg)  { /* stage, commit, push */ }

  // --- control-plane (capability-flagged) ---
  async openPullRequest({ from, to, title }) {        // PR == MR on GitLab
    const api = new Gitlab({ token: this.auth.token() })
    return api.MergeRequests.create(this.project, from, to, title)
  }
  verifyWebhook(headers, body) {                       // HMAC signing token
    return hmacEqual(headers['x-gitlab-token'], this.auth.webhookSecret(), body)
  }
}

export default definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitProviderRef, impl: (ctx) => new GitLabProvider(ctx.auth) }],
})
```
*Listing 22 — a complete provider: data-plane via isomorphic-git, control-plane via Gitbeaker, capabilities flagged, auth by reference. Selected with git: gitlab in ever.yml (§46) — nothing else in the framework changes.*

A contribution extension (a protocol, middleware, render kit) is the same shape with `register()` instead of `provides` (§47). This one file is the entire surface area a new Git host needs — the modularity claim of Part VII, made concrete.

