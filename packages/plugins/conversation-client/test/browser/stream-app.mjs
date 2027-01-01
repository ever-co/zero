/** 058. Public fixture application bundled by the Node deployment test. */
import { renderedHost } from "../../../../runtime/test/web/rendered-host.ts";
import rendered from "../../../../runtime/test/web/rendered-v1.json" with { type: "json" };
import pages from "../../../../runtime/test/web/site-v1.json" with { type: "json" };
import progressive from "../../../../runtime/test/web/progressive-v1.json" with { type: "json" };

const { navigation, section } = progressive;
const app = renderedHost(rendered, undefined, { ...pages.site, navigation });
const guide = "/articles/%C3%A9";

// Test-only coordination lives outside the application. No timer releases the section.
let release, reads = 0, drops = 0;
export default async function handle(input, signal) {
  if (input.url === "/before-headers") throw new Error("private diagnostic");
  const path = input.url;
  const request = new Request("http://127.0.0.1" + path, { method: input.method, headers: input.headers, signal });
  if (path === guide && input.method === "HEAD") release?.();
  let sent = false;
  const response = await app.handleProgressive(request, async stop => {
    if (sent) return;
    sent = true;
    reads++;
    if (path === "/articles/failure") throw new Error("private diagnostic");
    if (path === "/" || path === "/articles/drop") {
      const bounded = AbortSignal.any([stop, AbortSignal.timeout(15000)]);
      const gate = Promise.withResolvers();
      if (path === "/") release = gate.resolve;
      bounded.addEventListener("abort", () => gate.reject(bounded.reason), { once: true });
      try {
        bounded.throwIfAborted();
        await gate.promise;
      } finally {
        if (path === "/") release = undefined;
        else if (stop.aborted) drops++;
      }
    }
    return section;
  });
  if (path === "/articles/watch" && input.method === "HEAD") {
    response.headers.set("x-test-reads", String(reads));
    response.headers.set("x-test-drops", String(drops));
  }
  return response;
}
