/** 056 FR-001. Preserve both service selection dialects at the host boundary. */
import { expect, it } from "vitest";
import { selectionFromEverYml } from "../src/config/materialize.js";
import { pluginOptionsFromEverYml, EVE_PLUGIN_NAME } from "../src/config/eve-options.js";

const options = { mode: "attach", channels: ["http"] };

it.each([
  { runtime: "eve", eve: options },
  { runtime: EVE_PLUGIN_NAME, eve: options },
  { providers: { agent: "ever-plugin-runtime-eve" }, runtime: { eve: options } },
  { providers: { agent: "eve" }, eve: options },
  { runtime: { target: "eve", eve: options } },
])("binds the service and passes its options without mutating configuration", (raw) => {
  const snapshot = structuredClone(raw);
  expect(selectionFromEverYml(raw)).toMatchObject({ ok: true, selection: { providers: { runtime: "eve" } } });
  expect(pluginOptionsFromEverYml(raw)).toEqual({ [EVE_PLUGIN_NAME]: options });
  expect(raw).toEqual(snapshot);
});

it.each([
  { runtime: "flue", providers: { agent: "eve" } },
  { runtime: "eve", providers: { agent: "flue" } },
  { runtime: { target: "eve", eve: options }, eve: options },
  { runtime: "eve", eve: "attach" },
])("rejects ambiguous or malformed service configuration", raw => {
  expect(selectionFromEverYml(raw).ok).toBe(false);
});
