/** 056 FR-004. A service already on the port is never the supervised child. */
import { createServer } from "node:net";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { parseEveConfig } from "../src/config.js";
import { createSupervisedService } from "../src/service/supervise.js";

it("refuses an occupied port before starting or probing a development service", async () => {
  await using server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port assigned");
  const spawn = vi.fn(), makeClient = vi.fn();
  const supervisor = createSupervisedService({
    config: parseEveConfig({ localPort: address.port }),
    projectDir: "fixture", spawn, makeClient, resolveSecret: () => undefined, dev: true, checkPort: true,
  });
  expect(supervisor.baseUrl).toBe("http://127.0.0.1:" + address.port + "/eve/v1");
  await expect(supervisor.startOrAttach()).rejects.toMatchObject({ code: "EADDRINUSE" });
  expect(spawn).not.toHaveBeenCalled();
  expect(makeClient).not.toHaveBeenCalled();
});

it("limits port selection to an explicit local subprocess", () => {
  for (const localPort of [null, 0, 80, 2.5, 65536, "43117", NaN]) {
    expect(() => parseEveConfig({ localPort })).toThrow("localPort");
  }
  expect(() => parseEveConfig({ localPort: 43117, mode: "attach" })).toThrow("localPort");
});
