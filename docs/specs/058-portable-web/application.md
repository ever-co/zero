# A local website and a private agent

The [portable app](../../../examples/portable-app) is a fictional trail guide. A reader can
browse the same grounded routes as HTML, JSON and Markdown, then ask a private trail guide
about a walk. The application runs on loopback with an offline source and no credentials.

## Acceptance criteria

- Mount public, parameterized and private pages with `createDocumentApplication`. Compose
  the HTML kit layouts through the runtime. Export concrete public pages with their JSON
  and Markdown surfaces. Include no session data or private paths in the artifact.
- Bind only to IPv4 loopback and pin the Host and Origin to the actual bound address.
  Ignore forwarded identity. Keep anonymous pages independent of sessions.
- Open a fresh demo identity only through an explicit same-origin form with a one-use
  challenge. Rotate the cookie and CSRF token at admission. Use opaque, expiring,
  HTTP-only, same-site cookies and a private, non-cacheable response for every session page.
- Derive the tenant, actor, action grant and authorized conversation from server state.
  Submit only a bounded message, CSRF token and retry key. Reject duplicate or extra fields.
  Use `createConversationAction` for the effect, with server-owned audit, receipt storage
  and replay checks. Escape all transcript text. Signing out revokes future reads and writes.
- Exercise the running server over real HTTP. Check public media negotiation, private
  authorization, login, invalid input, origin and CSRF rejection, replay, key conflict,
  a second independent visitor, sign-out and deterministic export. Require no network
  services, credentials or generated executable code.

## Presentation

This is a new example with no pre-existing screens. Keep the public guide, guest admission
and notebook on the same spacing scale. Take the colors from paper and evergreen ink,
use legible field-guide headings, and mark the sample terrain with a small elevation
profile derived from the route data. Keep actions in native HTML controls, label every
field, show keyboard focus and fit the notebook on narrow screens without horizontal scroll.
