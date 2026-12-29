/** 056 FR-004, 059 FR-005. Ephemeral identities for a loopback fixture only. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eveChannel } from "eve/channels/eve";
import { extractBearerToken, type AuthFn } from "eve/channels/auth";

const host: AuthFn<Request> = (request) => {
  const seed = process.env.EVE_ROUTE_AUTH_TOKEN;
  const actual = extractBearerToken(request.headers.get("authorization"));
  if (!seed || !actual) return null;
  const accepts = (expected: string) => Buffer.byteLength(actual) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  if (accepts(seed)) {
    return { attributes: {}, authenticator: "host", principalId: "probe", principalType: "service" };
  }
  for (const principalId of ["reader", "guest", "alice", "bob"]) {
    if (accepts(createHmac("sha256", seed).update(principalId).digest("base64url"))) {
      return { attributes: {}, authenticator: "host", principalId, principalType: "user" };
    }
  }
  return null;
};
export default eveChannel({ auth: [host] });
