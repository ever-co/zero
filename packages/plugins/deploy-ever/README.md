# @ever-zero/deploy-ever

The **Ever One** deploy target: `0 deploy` ships a data repo to Ever One's managed runtime, the hosted Ever Zero platform (Ever One parity R150/R151; Ever One plan §3.10 and spec 012 §4).

The `0` CLI bundles it, so a repo linked to Ever One works with no extra install. A repo is linked to Ever One when `ever.yml` has `link.target: ever` (what `0 link --project <slug>` writes after `0 login`) or `deploy: ever`.

```yaml
# ever.yml
link:
  project: acme-careers   # the Ever One project slug
  target: ever
```

## How a deploy works

Ever One **builds from Git**. `0 deploy` asks Ever One to deploy the linked project with `POST /v1/deployments { project, environment, ref? }`. Ever One clones the project's repository at that ref and runs `0 build` on its runners. Push the ref first: there is no upload of a local build. The verb waits until the deployment settles (`ready`, `error` or `canceled`) and prints its URL.

| Deploy | Host |
| --- | --- |
| `0 deploy --prod` | `<project>.sites.example` |
| `0 deploy` (preview, no ref found) | `<project>-preview.sites.example` |
| `0 deploy --ref feature/x` | `<project>-feature-x.sites.example` |
| `0 deploy --ref pr:42` | `<project>-pr-42.sites.example` |
| `0 deploy --target staging` | `<project>-staging.sites.example` |

The URL comes from Ever One's answer, never from a guess. `sites.example` stands for Ever One's sites zone, which Ever One's configuration sets.

### Which ref a preview builds

Ever One spec 012 §4 sets the order:

1. `--ref`. It accepts:
   - a branch;
   - `pr:<n>`, written `refs/pull/<n>/head` on GitHub and `refs/merge-requests/<n>/head` on GitLab, depending on the project's Git host;
   - `tag:<t>`;
   - `commit:<sha>`;
   - any `refs/…` ref.
2. The CI's PR ref. On a GitHub `pull_request*` event this is `GITHUB_REF` when it is `refs/pull/<n>/merge|head`. Otherwise (e.g. `pull_request_target`, where `GITHUB_REF` is the base branch) it is the PR number from the event payload, sent as `refs/pull/<n>/head`. A PR event never falls back to the fork's branch name. On GitLab it is `refs/merge-requests/$CI_MERGE_REQUEST_IID/head`. Ever One builds a PR from its head.
3. The CI ref. A tag build sends `refs/tags/<t>` (`GITHUB_REF`, `CI_COMMIT_TAG`); a branch build sends the branch (`GITHUB_REF_NAME`, `CI_COMMIT_REF_NAME`).
4. The checked-out branch (`git symbolic-ref --short HEAD`).
5. No ref, which means the environment's own host.

The PR ref beats the branch, so a fork's `main` never lands on the base repo's `branch:main` preview. Production sends a ref only when `--ref` is given. A ref that `git check-ref-format` (or Ever One) would refuse is rejected before any request. This includes `refs/remotes/…` and `refs/notes/…`. A sha must be the full 40 or 64 hex; a short one is just a branch name to git.

## The other verbs

| Verb | On Ever One |
| --- | --- |
| `0 promote <dpl_…>` | `POST /v1/deployments/{id}/promote`. Re-points **production** at that deployment's render, with no rebuild |
| `0 rollback [dpl_…]` | `POST /v1/deployments/rollback`. A bare rollback re-points production at its previous ready deployment. `0 rollback <dpl_…>` re-points that deployment's own environment (or per-ref preview) at it, never production at a preview build |
| `0 promote status` / `0 rollback status` | production's pointer (`GET /v1/deployments/current`) |
| `0 inspect <dpl_…> [--logs]` | the deployment and, with `--logs`, its build log. Ever One reports no tier mix, so the field stays empty and is never invented |
| `0 deployments` | the hosted history |
| `0 logs [--level …] [--follow]` | `GET /v1/logs`; `--follow` polls |
| `0 domains <ls\|add\|verify\|attach\|detach\|rm>` | `/v1/domains`. `attach` defaults to the linked project |
| `0 alias` | **unsupported**: Ever One has no alias endpoint. Previews get one host per ref, and custom domains attach to production |

Promote and rollback skip the CLI's local render checks, because a hosted id is Ever One's deployment id, not a local `ever.output/` render. Ever One validates the id: an unknown id exits 4, and "no earlier ready deployment" exits 3. A hosted deploy records no local `ever.output/deployments.json` row, because Ever One keeps the history. `--prebuilt` is refused: there is no local render to ship.

## The hosted `0 ui` (R73/R101)

When Ever One runs `0 ui` for a project, it calls the dashboard's JSON API **server-side**: `GET /_ever/api/v1/{pages,view}?t=<EVER_UI_TOKEN>`, with `x-ever-project: <slug>` and `x-ever-viewer: <account id>`. With `EVER_UI_TOKEN` set, `0 ui` runs in the dashboard's hosted mode:

- **Gate.** Ever One's fixed token gates every request (≥ 32 characters, compared in constant time). A weaker token fails loudly rather than serving an ungated dashboard.
- **Narrowing.** `everOneAuthorizationPort()` maps the two headers to a `ViewerScope` of exactly one project, never all projects. It denies a request whose identity is missing, blank, repeated or malformed.
  - The port can only narrow. `@ever-zero/plugin-ui` intersects it with any other port.
  - `EVER_PROJECT` optionally pins the one project this UI serves.
  - The headers are read only after the token check passes.
- **Output.** `0 ui` listens on exactly `PORT` (a busy port fails; it never moves to another) and opens no browser. It never prints its URL, which carries the token, so the token stays out of the job log.

**Not reached by Ever One yet.** Ever One makes these calls to the project's **deployed site** (its `ever-one` site runs `node server/index.mjs`), not to a `0 ui` process, and the site runtime does not mount the dashboard API. Until the site serves it (or Ever One runs `0 ui` beside the site), this mode is built and tested but unused.

## Credentials

Every verb uses `EVER_ONE_TOKEN` (a CI secret, for its own host only) or the stored `0 login` for the host. The key is referenced by name and never written to `ever.yml`. A missing link or login is reported by the verb that needed it: `NotLinkedToEverOneError` says "run `0 link`", and `EverOneNotLoggedInError` says "run `0 login`".

## Surface

| Export | Role |
| --- | --- |
| default plugin | binds the `ever` `DeployTarget` (`DeployTargetRef`) and the CLI's `DeployTargetOps`, both lazy |
| `createEverOneHosted({ cwd, … })` | the resolved bundle: `ops`, `target`, `deployments`, `logs`, `domains` |
| `lazyEverOneBundle(opts)` | the same bundle, resolved on first use (what the CLI wires) |
| `resolveDeployRef`, `toGitRef`, `assertValidRef`, `gitCurrentBranch` | ref resolution |
| `everOneUiHosting(env)`, `everOneAuthorizationPort({ project? })` | the hosted `0 ui`: Ever One's token + the header-scoped narrowing port |
| `toOpsDeployment`, `toLogEntry`, `toDomain` | the Ever One → framework mappings |
| `NotLinkedToEverOneError`, `UnsupportedOnEverOneError`, `EverOneDeployFailedError`, `InvalidRefError` | typed failures |

```bash
pnpm --filter @ever-zero/deploy-ever test
```
