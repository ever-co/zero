/** 068 FR-005. Public UCP discovery for an existing read-only Common service. */
const version = "2026-08-25";
const specification = "https://ucp.dev/" + version;
const path = "/.well-known/ucp";

export interface CommerceDiscovery {
  /** Business origin and the exact REST service base URL. */
  readonly origin: string;
  readonly endpoint: string;
  /** Confirm the reviewed read-only service is still available for public discovery. */
  readonly publish: () => boolean | Promise<boolean>;
}

/** Mount only when the host already serves the Common Ask operation. No actions are registered. */
export function createCommerceDiscovery(config: CommerceDiscovery) {
  const { origin, endpoint, publish } = config;
  let target: URL;
  try { target = new URL(endpoint); } catch { throw new Error("Invalid commerce service"); }
  if (target.protocol !== "https:" || origin !== target.origin || target.username || target.password ||
      target.href !== endpoint || /[?#]/.test(endpoint) || target.pathname === path ||
      typeof publish !== "function") throw new Error("Invalid commerce service");
  // Construct an allowlisted profile. Never serialize host configuration or incoming headers.
  const body = JSON.stringify({ ucp: {
    version,
    services: {
      "dev.ucp.common": [{
        version, transport: "rest", endpoint,
        spec: specification + "/specification/overview/",
        schema: specification + "/services/common/rest.openapi.json",
      }],
    },
    capabilities: {
      "dev.ucp.common.ask": [{
        version, spec: specification + "/specification/common/ask/",
        schema: specification + "/schemas/common/ask.json",
      }],
    },
    payment_handlers: {},
  } });
  const denied = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  return async (request: Request): Promise<Response> => {
    if (request.url !== origin + path) return denied();
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD", "cache-control": "no-store" } });
    }
    try {
      if (await publish() !== true || request.signal.aborted) return denied();
    } catch { return denied(); }
    return new Response(request.method === "HEAD" ? null : body, { headers: {
      "content-type": "application/json", "cache-control": "public, max-age=0, must-revalidate",
      "content-length": String(new TextEncoder().encode(body).length),
      "x-content-type-options": "nosniff",
    } });
  };
}
