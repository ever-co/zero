# Ever Zero deployments: DigitalOcean Kubernetes (retired)

> **Legacy.** This DigitalOcean path is retired: its workflows run only when the repository variable `DO_ENABLED`
> is `true`. The docs site is now built in-cluster by [`k8s-build-docs.yml`](../.github/workflows/k8s-build-docs.yml)
> into `ghcr.io/ever-co/ever-zero-docs` (tags `dev` / `stage` / `prod` from `develop` / `stage` / `main`) and
> deployed with GitOps. `zero-docs.ever.co` is public; there is no Basic-Auth gate. The rest of
> this page describes the old setup.

The docs site was deployed to a DigitalOcean Kubernetes cluster behind an nginx
ingress. The `@ever-zero/deploy-vercel` plugin is a framework *capability for
users* and is unaffected.

## What deploys

| Surface | Image | Host | Manifest |
|---------|-------|------|----------|
| Documentation site (`apps/docs` + root `docs/`) | `registry.digitalocean.com/ever/ever-zero-docs` (**private**) | `zero-docs.ever.co` | [`k8s/k8s-manifest.docs.prod.yaml`](k8s/k8s-manifest.docs.prod.yaml) |

## TLS

TLS terminates at the Cloudflare edge; the origin ingress serves HTTP (and
HTTPS with the controller default certificate, acceptable to Cloudflare
"Full" mode). No `force-ssl-redirect` at the origin — it would loop under
"Flexible".

## CI/CD flow

```
push to main (docs/ or apps/docs changes)
  → docker-build-publish-docs-prod.yml   builds + pushes registry.digitalocean.com/ever/ever-zero-docs
  → deploy-do-docs-prod.yml (workflow_run) kubectl apply + rollout restart
```

### Required GitHub repository secrets

| Secret | Purpose |
|--------|---------|
| `DIGITALOCEAN_ACCESS_TOKEN` | doctl registry login (push `ever/ever-zero-docs`) |
| `DO_DOCS_KUBECONFIG_B64` | base64 kubeconfig for the cluster |

### Image pull (one-time)

Images stay **private** in the DigitalOcean registry. The cluster
pulls them through the `registry-ever` pull secret: the cluster is added to
the registry integration (`doctl kubernetes cluster registry add <cluster-id>`),
the secret is applied from `doctl registry kubernetes-manifest`, the `default`
ServiceAccount carries it in `imagePullSecrets`, and the manifest references
it explicitly as well. Nothing is published publicly.

## Manual deploy from a workstation

```bash
doctl registry login
docker build -f .deploy/docker/docs/Dockerfile -t registry.digitalocean.com/ever/ever-zero-docs:latest .
docker push registry.digitalocean.com/ever/ever-zero-docs:latest
KUBECONFIG=<path-to-kubeconfig.yaml> kubectl apply -f .deploy/k8s/k8s-manifest.docs.prod.yaml
KUBECONFIG=<path-to-kubeconfig.yaml> kubectl rollout restart deployment/ever-zero-docs
```
