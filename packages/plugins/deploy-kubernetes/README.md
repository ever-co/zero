# @ever-zero/deploy-kubernetes

A **bring-your-own Kubernetes** `DeployTarget` plugin for Ever Zero (pricing Phase 6, plan §5.1 row 4).
Deploys an Ever Zero app into **the customer's own cluster** — supplied via the `KUBECONFIG` secret
(referenced by NAME, never stored; Principle 9).

## What it does

- **Provides** the `kubernetes` target behind `DeployTargetRef` — exactly one deploy target wins per
  environment, selected in `ever.yml` (`deploy.target: kubernetes`). Adding it needs **no core edit**
  (FR-015).
- **Host mapping** (plan §5.1 row 4): the request pipeline runs as a container in a **Deployment**
  behind an **Ingress/CDN**, built from the committed Nitro `node-server` bundle via the shared
  [`@ever-zero/deploy-container`](../deploy-container) bake; Tier-0 static head is served behind the
  Ingress; Tier-1 + the semantic cache live on an **in-cluster PVC-backed Redis** (`cacheDriver:
  "redis"`).
- **Honesty rule** (NFR-006): baking is creds-free and local; the privileged image build + push +
  `kubectl apply` (Deployment/Service/Ingress) is **env-gated**. Until a real apply surfaces the
  Ingress host via `KUBERNETES_DEPLOY_URL`, `deploy()` reports `provisioning:{status:"pending"}` and
  **omits** the `url` — it never fabricates one.

## BYO ≠ markup

This is a **BYO** target: the customer owns the nodes and pays their provider directly. The free Apache-2.0
framework plugin carries **no billing**. On the Ever Zero **Platform**, BYO-k8s usage is charged only the
thin **5% control-plane fee** on observed node-hours (min $10/cluster/mo, decision D3) — **never** the
Ever Zero-hosted compute markup (which applies only to nodes Ever Zero runs).

## Config (`ever.yml`)

```yaml
deploy:
  target: kubernetes
```

Secrets (by name, resolved at deploy time):

- `KUBECONFIG` — the customer's cluster credential.
- `KUBERNETES_DEPLOY_URL` — set by a real apply to the deployed Ingress host (post-apply only).

## License

Apache-2.0.
