# Host-owned server actions

A document handler accepts GET and HEAD. A mutation uses a separate, explicitly registered
POST endpoint. The application host chooses the URL, grant, input schema, mutation, audit
destination and affected views. A rendered document or incoming payload cannot register code.

## Bind the endpoint at boot

This TypeScript example expects the host's session service, business repository, audit sink
and runtime. Use a single ledger across requests.

```ts
import { createMemoryActionLedger, createServerAction } from "@ever-zero/runtime";
import { z } from "zod";

const ledger = createMemoryActionLedger();
const saveProfile = createServerAction({
  url: "https://app.example/actions/save-profile",
  action: "profile.save",
  ledger,
  input: z.object({ name: z.string().trim().min(1).max(100) }).strict(),
  authenticate: request => sessions.identity(request),
  verifyCsrf: (token, actor, request) => sessions.verifyCsrf(request, actor, token),
  audit: event => auditLog.append(event),
  async execute({ name }, context) {
    const saved = await profiles.updateName({
      tenantId: context.tenantId,
      principalId: context.principalId,
      idempotencyKey: context.idempotencyKey,
      name,
    });
    if (!saved) return { ok: false, reason: "conflict" };
    return { ok: true, data: { saved: true } };
  },
  async invalidate() {
    await runtime.invalidate({ cause: "data", routes: ["/profile", "/people"] });
  },
});
```

Mount `saveProfile(request)` on its exact external URL. The host must provide a trustworthy
canonical URL behind a reverse proxy. Use HTTPS except for local loopback development.
The session service returns either no identity or a verified tenant ID, principal ID and
explicit grant list. Verify the CSRF token against that same authenticated session. Authenticate
again on replay. The handler requires an exact Origin field and a custom token header.
See the [OWASP guidance on session-bound tokens and origin checks](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

Authorization to call an action is the first gate. The business repository must still restrict
the target object to the verified tenant and principal and enforce its own transactional rules.
The host owns any required human approvals. Use a dedicated schema that rejects unknown fields
and return only safe JSON. Do not send backend error text to the caller.

## Submit a mutation

```ts
const operationKey = crypto.randomUUID();
const response = await fetch("/actions/save-profile", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-CSRF-Token": csrfToken,
    "Idempotency-Key": operationKey,
  },
  body: JSON.stringify({ name: "Ada" }),
});
```

Use one key per distinct operation. Retry with the same key and identical bytes. A key
contains 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. The client must
obtain the CSRF token from the authenticated session. Browsers supply Origin automatically.

## Outcomes and recovery

All responses use `Cache-Control: private, no-store`. The rendering cache never stores a
mutation response. The ledger separately retains the operation receipt for retry handling.
The audit callback receives only the action, principal, tenant and invocation ID before the
first execution. A failed audit prevents mutation.

| Status | Meaning |
|---|---|
| 200 | Success or a replay of the same completed operation. Read the `data` field. |
| 400, 413, 415, 422 | Missing or invalid key, malformed JSON, body over 65,536 bytes, unsupported media type or rejected input. |
| 401, 403 | Missing identity, disallowed origin, invalid CSRF token, missing grant or business denial. |
| 404, 405 | Unknown endpoint or object, or an unsupported method. |
| 409 | The same key contains different request bytes or a business rule rejected a conflict. |
| 500 | Backend failure. An indeterminate mutation may already have committed. Reconcile before trying a new key. |
| 503 | Capacity, audit or invalidation failure. For `invalidation-pending`, retry the same operation. Only invalidation runs again. |

Use `createMemoryActionLedger()` for a single process. By default it keeps at most 256 records
and retains settled receipts for 15 minutes. It rejects new work at capacity and keeps unfinished
invalidation attempts until recovery. The in-memory ledger does not survive a restart. Multiple
replicas require an atomic shared `ActionLedger`, a business transaction that deduplicates by
the same scope and a durable outbox for retryable invalidation. The replay scope includes
the endpoint, action, tenant, principal and operation key. Keep receipt storage private.
Restrict successful response JSON to 65,536 bytes.

## Cross-language admission

TypeScript `authorizeAction` and Rust `ever_zero_web::actions::authorize_action` apply the
same admission cases in `packages/runtime/test/fixtures/action-v1.tsv`. An accepted request
still requires schema validation, audit and idempotent execution. Rust currently supplies the
admission decision. The complete POST handler is available in TypeScript.
