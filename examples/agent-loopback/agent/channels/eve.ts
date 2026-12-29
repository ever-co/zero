/** 056 FR-004. Single local caller with an ephemeral credential. */
import { timingSafeEqual } from "node:crypto";
import { eveChannel } from "eve/channels/eve";
import { extractBearerToken, type AuthFn } from "eve/channels/auth";

const host: AuthFn<Request> = (request) => {
  const expected = process.env.EVE_ROUTE_AUTH_TOKEN;
  const actual = extractBearerToken(request.headers.get("authorization"));
  if (!expected || !actual || Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) return null;
  return { attributes: {}, authenticator: "host", principalId: "loopback-check", principalType: "user" };
};
export default eveChannel({ auth: [host] });
