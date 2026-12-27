/**
 * `0 serve` — a thin ALIAS of `0 dev` (FR-006). Many web toolchains spell the local preview server
 * `serve`; this command exists so muscle memory works (`0 serve` === `0 dev`). It SUBCLASSES `Dev` and
 * inherits its flags + the entire `oneShot` body verbatim — same REAL dev server, same port
 * auto-fallback, same `--json` listening flush — so the two commands never drift. Declaring it as a
 * real command file (rather than only an oclif `aliases` entry on `Dev`) keeps it discoverable under
 * the ESM command loader and gives `0 serve --help` its own clean summary.
 *
 * `static aliases = ["serve"]` is ALSO set on `Dev` so `0 serve` resolves even when the alias-resolver
 * path is taken; both routes land on the identical behavior (additive — `0 dev` is unchanged).
 */

import Dev from "./dev.js";

export default class Serve extends Dev {
  static override summary = "Alias of `0 dev`: run the renderer locally with live reload + preview URL.";
  static override description =
    "An alias of `0 dev` (the conventional `serve` spelling). Identical behavior: assembles the dev " +
    "PLAN, starts a REAL local dev server, auto-falls-back to the next free port on EADDRINUSE, and " +
    "flushes the previewUrl as soon as it is listening under `--json`. See `0 dev --help` for flags.";
  static override examples = [
    "0 serve            # same as `0 dev`",
    "0 serve --port 4000",
    "0 serve --once     # render + bind + report the URL, then exit (CI)",
  ];
}
