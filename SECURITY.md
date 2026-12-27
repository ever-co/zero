# Security policy

## Report a vulnerability

Please do not open a public issue or pull request for a security problem. Report it privately:

1. **GitHub:** <https://github.com/ever-co/zero/security/advisories/new>. Only you and the maintainers can see the report,
   and we can discuss it and prepare the fix from the same place.
2. **Email:** <mailto:security@ever.co>.

Please include as much of the following as you can:

- the affected package (runtime, kernel, a plugin, the CLI, the dashboard) and the commit or version;
- the type of issue (for example a policy-gate or sandbox escape, prompt injection that reaches an action, secret exposure,
  XSS, SSRF, cross-visitor cache leakage);
- step-by-step instructions to reproduce it, with a proof of concept if you have one;
- the impact: what an attacker can do, and what access they need first;
- any configuration the issue depends on (`ever.yml`, plugins, deploy target, environment variables, reverse proxy).

Please test only against your own installation. Do not test against sites or data that belong to other people, and do not run
denial-of-service or spam tests against our services.

## What happens next

- We aim to acknowledge your report promptly, and we keep you updated while we investigate and fix it.
- We fix confirmed issues on `develop` and publish a GitHub Security Advisory once the fix is available.
- We credit reporters in the advisory, unless you ask us not to.
- Please keep the details private until the advisory is published.

## Security notes for self-hosting

- Secrets are referenced by name and resolved through a secrets provider. Never put a secret value in `ever.yml`, the data
  repo, a test fixture or a log line.
- Generated code passes the policy gate before it is compiled or executed. Keep the `strict` or `balanced` profile unless you
  trust every source the site is grounded in.
- `0 ui` listens on loopback with a session token by default. Expose it on a network only with the token mode enabled.
- Install only plugins you trust, and grant each one only the hosts, secrets and file access it declares.

The threat model is in [`docs/design/appendix-f-threat-model.md`](docs/design/appendix-f-threat-model.md).
